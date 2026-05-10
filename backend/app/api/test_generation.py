from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import json
import logging
import re
from typing import Any

from fastapi import APIRouter, HTTPException
from openai import APIError, APITimeoutError, OpenAI

from app.core.config import settings
from app.schemas.models import (
    GenerateTestCasesRequest,
    GenerateTestCasesResponse,
    GenerateTestPointsRequest,
    GenerateTestPointsResponse,
    GeneratedTestPoint,
    ParseSummary,
    TreeNode,
)

router = APIRouter()
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class TimeThreshold:
    raw: str
    value: float
    unit: str


@router.post("/test-points/generate", response_model=GenerateTestPointsResponse)
async def generate_test_points(payload: GenerateTestPointsRequest) -> GenerateTestPointsResponse:
    # 第一阶段：需求文档 -> 测试点。DeepSeek 模式必须走真实模型，Mock 模式仅用于本地演示。
    logger.info(
        "Generate test points requested: model=%s requirement_chars=%s extra_chars=%s",
        payload.model,
        len(payload.requirementText or ""),
        len(payload.extraRequirement or ""),
    )
    if _is_deepseek(payload.model):
      return _generate_test_points_with_deepseek(payload)
    text = (payload.requirementText or "").strip()
    extra = (payload.extraRequirement or "").strip()
    points = _build_points(text, extra)
    module_tree = _points_to_tree(points)
    risks = _risk_warnings(text, points)
    need_confirm = [point.title for point in points if point.needConfirm]
    return GenerateTestPointsResponse(
        moduleTree=module_tree,
        testPoints=points,
        parseSummary=ParseSummary(
            moduleCount=len({point.module for point in points}),
            testPointCount=len(points),
            riskWarnings=risks,
            needConfirmItems=need_confirm,
            suggestions=_parse_suggestions(text, points),
        ),
    )


@router.post("/test-cases/generate", response_model=GenerateTestCasesResponse)
async def generate_test_cases(payload: GenerateTestCasesRequest) -> GenerateTestCasesResponse:
    # 第二阶段：已确认测试点 -> 结构化用例。这里不从旧 tree 自动生成，避免串用历史数据。
    if _is_deepseek(payload.model):
        return _generate_test_cases_with_deepseek(payload)
    cases = [_point_to_case(point, index) for index, point in enumerate(payload.selectedTestPoints, start=1)]
    validated = validateGeneratedCases(cases, payload.requirementText, payload.selectedTestPoints)
    return GenerateTestCasesResponse(
        cases=validated,
        summary={
            "caseCount": len(validated),
            "needConfirmCount": sum(1 for item in validated if Stringy(item.get("Status")) == "待确认"),
            "message": f"测试用例生成成功，共生成 {len(validated)} 条用例",
        },
    )


def _is_deepseek(model: str | None) -> bool:
    return (model or "").strip().lower() in {"deepseek", "deepseek ai"}


def _deepseek_client() -> OpenAI:
    if not settings.deepseek_api_key:
        raise HTTPException(status_code=503, detail="DeepSeek API 未连接，请前往设置页检查配置")
    return OpenAI(
        api_key=settings.deepseek_api_key,
        base_url=settings.deepseek_base_url,
        timeout=settings.ai_timeout_seconds,
    )


_TEST_POINTS_TOP_KEYS = frozenset({"moduleTree", "testPoints", "parseSummary"})
_UNWRAP_KEYS = ("outputSchema", "result", "data", "response", "body", "answer", "content", "parsed")


def _camel_case_keys_top(d: dict) -> dict:
    alias = {"module_tree": "moduleTree", "test_points": "testPoints", "parse_summary": "parseSummary"}
    return {alias.get(k, k): v for k, v in d.items()}


def _unwrap_test_points_payload(raw: dict) -> dict:
    """模型常把合法结构包在 outputSchema / data 里，或与用户输入同构嵌套，这里尽量解包。"""
    seen: set[int] = set()

    def walk(obj: dict) -> dict:
        oid = id(obj)
        if oid in seen:
            return obj
        seen.add(oid)
        obj = _camel_case_keys_top(obj)
        if _TEST_POINTS_TOP_KEYS.issubset(obj.keys()):
            return obj
        for key in _UNWRAP_KEYS:
            inner = obj.get(key)
            if isinstance(inner, dict):
                got = walk(inner)
                if _TEST_POINTS_TOP_KEYS.issubset(got.keys()):
                    return got
        return obj

    return walk(raw)


def _repair_tree_node(node: Any) -> dict[str, Any]:
    if isinstance(node, str):
        return {"name": node.strip() or "未命名", "children": None}
    if not isinstance(node, dict):
        return {"name": "未命名", "children": None}
    name = node.get("name") or node.get("label") or node.get("title") or "未命名"
    name = str(name).strip() or "未命名"
    children = node.get("children")
    if children is None:
        out_children = None
    elif isinstance(children, list):
        out_children = [_repair_tree_node(c) for c in children]
    else:
        out_children = None
    out: dict[str, Any] = {"name": name, "children": out_children}
    if node.get("id") is not None and str(node.get("id")).strip():
        out["id"] = str(node["id"])
    if node.get("source_ref"):
        out["source_ref"] = str(node["source_ref"])
    return out


def _repair_test_point_dict(p: dict, index: int) -> dict:
    q = dict(p)

    def clean_text(field: str, default: str = "") -> None:
        value = q.get(field)
        q[field] = default if value is None else str(value).strip()

    if not str(q.get("id") or "").strip():
        q["id"] = f"TP-{index + 1:03d}"
    else:
        q["id"] = str(q["id"]).strip()
    module = str(q.get("module") or "").strip() or "未识别模块"
    section = str(q.get("section") or "").strip() or "功能校验"
    q["module"] = module
    q["section"] = section
    group = str(q.get("group") or "").strip()
    q["group"] = group
    folder = str(q.get("folder") or "").strip()
    if not folder:
        q["folder"] = f"{module} > {section} > {group}" if group else f"{module} > {section}"
    title = str(q.get("title") or "").strip() or f"未命名测试点{index + 1}"
    q["title"] = title
    clean_text("dimension", "正常功能")
    clean_text("designMethod", _infer_design_method(title, q.get("dimension")))
    clean_text("description")
    clean_text("briefPrecondition")
    clean_text("briefAction")
    clean_text("briefExpected")
    clean_text("suggestedType", "Functionality")
    clean_text("suggestedPriority", "P1-Medium")
    clean_text("sourceRequirement")
    nc = q.get("needConfirm")
    if isinstance(nc, str):
        q["needConfirm"] = nc.strip().lower() in {"true", "1", "yes", "是"}
    else:
        q["needConfirm"] = bool(nc)
    clean_text("confirmNote")
    sel = q.get("selected", True)
    if isinstance(sel, str):
        q["selected"] = sel.strip().lower() not in {"false", "0", "no", "否"}
    else:
        q["selected"] = sel is not False
    return q

def _normalize_deepseek_test_points_payload(raw: Any) -> dict:
    # DeepSeek 偶尔会把目标 JSON 包进 data/result/outputSchema；这里统一修复成接口模型。
    if not isinstance(raw, dict):
        raise HTTPException(status_code=502, detail="AI 返回格式异常：根节点不是 JSON 对象")
    data = _unwrap_test_points_payload(raw)
    if not _TEST_POINTS_TOP_KEYS.issubset(data.keys()):
        keys_preview = ",".join(sorted(data.keys()))[:240]
        raise HTTPException(
            status_code=502,
            detail=(
                "AI 返回格式异常：顶层缺少 moduleTree / testPoints / parseSummary。"
                f"常见原因是模型把 JSON 包在了 outputSchema 里；已尝试自动解包仍失败。实际顶层键：{keys_preview}"
            ),
        )
    data["moduleTree"] = _repair_tree_node(data.get("moduleTree"))
    tps = data.get("testPoints")
    if not isinstance(tps, list):
        raise HTTPException(status_code=502, detail="AI 返回格式异常：testPoints 不是数组")
    data["testPoints"] = [_repair_test_point_dict(x, i) for i, x in enumerate(tps) if isinstance(x, dict)]
    ps = data.get("parseSummary")
    if not isinstance(ps, dict):
        ps = {}
    data["parseSummary"] = {
        "moduleCount": int(ps.get("moduleCount") or 0),
        "testPointCount": int(ps.get("testPointCount") or len(data["testPoints"])),
        "riskWarnings": [str(x) for x in (ps.get("riskWarnings") or []) if str(x).strip()],
        "needConfirmItems": [str(x) for x in (ps.get("needConfirmItems") or []) if str(x).strip()],
        "suggestions": [str(x) for x in (ps.get("suggestions") or []) if str(x).strip()],
    }
    return data


_CASES_TOP_KEYS = frozenset({"cases", "summary"})


def _unwrap_cases_payload(raw: dict) -> dict:
    if _CASES_TOP_KEYS.issubset(raw.keys()):
        return raw
    for key in _UNWRAP_KEYS:
        inner = raw.get(key)
        if isinstance(inner, dict) and _CASES_TOP_KEYS.issubset(inner.keys()):
            return inner
        if isinstance(inner, dict):
            for sub in inner.values():
                if isinstance(sub, dict) and _CASES_TOP_KEYS.issubset(sub.keys()):
                    return sub
    return raw


def _normalize_deepseek_cases_payload(raw: Any) -> dict:
    # 用例生成同样做结构修复，保障前端表格拿到稳定的 cases/summary。
    if not isinstance(raw, dict):
        raise HTTPException(status_code=502, detail="AI 返回格式异常：根节点不是 JSON 对象")
    data = _unwrap_cases_payload(raw)
    if "cases" not in data or not isinstance(data.get("cases"), list):
        keys_preview = ",".join(sorted(data.keys()))[:240]
        raise HTTPException(
            status_code=502,
            detail=f"AI 返回格式异常：缺少 cases 或 cases 不是数组。顶层键：{keys_preview}",
        )
    summary = data.get("summary")
    if summary is None or (not isinstance(summary, dict) and not isinstance(summary, str)):
        data["summary"] = {"caseCount": len(data["cases"]), "needConfirmCount": 0, "message": ""}
    return data


def _generate_test_points_with_deepseek(payload: GenerateTestPointsRequest) -> GenerateTestPointsResponse:
    # 真实模型生成：提示词要求严格 JSON，返回后仍执行归一化和 Pydantic 校验。
    # 让模型一次性返回 moduleTree/testPoints/parseSummary，前端只消费这份结构化结果。
    # 注意：user 消息里不要嵌套 outputSchema 等“示例 JSON”，否则模型容易把结果包在 outputSchema 里导致校验失败。
    system = (
        "你是资深冰箱软件测试专家。根据需求文档动态构建功能模块树和测试点列表。\n"
        "【输出 JSON 结构约束——必须严格遵守】\n"
        "1. 你只能输出一个 JSON 对象，顶层且仅有三个键：moduleTree、testPoints、parseSummary。\n"
        "2. 禁止在顶层包含 requirementText、extraRequirement、outputSchema、data、result 等其它键；"
        "不要把结果嵌套在 outputSchema 里。\n"
        "3. moduleTree：TreeNode，字段 name（字符串）、children（数组或 null）。"
        "根节点 name 一般为“冰箱软件测试点”；一级子节点为业务模块名，不要用“正常功能/边界测试”等测试维度当一级模块。\n"
        "4. testPoints：数组，每项必须包含：id、module、section、group、folder、title、dimension、designMethod、description、"
        "briefPrecondition、briefAction、briefExpected、sourceRequirement、needConfirm、"
        "suggestedType、suggestedPriority、confirmNote、selected；可选 group（场景分组字符串，可空）。\n"
        "5. designMethod 只能从以下方法中按语义选择：功能路径测试、等价类划分、边界值分析、状态迁移测试、条件组合/判定表、场景法、错误推测法、多端一致性、UI/文案/图标检查、可靠性/稳定性。\n"
        "6. folder 格式建议：一级模块 > 二级功能分组 > 场景分组（如 基本功能），不要用“正常功能”等维度名单独占一层业务路径。\n"
        "7. parseSummary：含 moduleCount、testPointCount、riskWarnings、needConfirmItems、suggestions。\n"
        "【测试设计规则】\n"
        "- 不要机械套用正常功能/边界/异常三件套；静态 UI、图标、按键布置类需求只生成基本检查和显示检查，不要凑时间边界。\n"
        "- 只有需求出现明确阈值（秒、分钟、温度、次数、长按/短按）时才生成边界测试；边界必须拆成不足阈值、阈值点、超过阈值三个独立测试点，不要合并成一个泛泛测试点。\n"
        "- 涉及长按、无操作计时、自动熄灭、自动锁定、超时退出时，覆盖基本功能、具体边界、中断/无效操作、计时重置或状态保持。\n"
        "- 涉及状态切换时，覆盖进入状态、退出状态、重复触发、已处于目标状态再次触发、异常中断后的状态保持。\n"
        "- 涉及 App、插件、显示板、设备本体、小爱、自动化等多端交互时，覆盖双向同步、App 状态同步和设备实际状态一致性。\n"
        "- 合理扩展但需求未明确时设置 needConfirm=true，并写清 confirmNote。\n"
        "- parseSummary.suggestions 要根据当前需求动态输出人工确认说明，例如图示/图标样式、按键范围、自动触发前置状态、反馈方式、同步时机、断电/OTA 后状态规则。"
    )
    user = json.dumps(
        {"requirementText": payload.requirementText or "", "extraRequirement": payload.extraRequirement or ""},
        ensure_ascii=False,
    )
    raw = _chat_json(system=system, user=user)
    raw = _normalize_deepseek_test_points_payload(raw)
    try:
        response = GenerateTestPointsResponse.model_validate(raw)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"AI 返回格式异常，请重新生成。若多次失败可缩短需求文本。原因：{str(exc)[:400]}",
        ) from exc
    if not response.moduleTree or not response.testPoints:
        raise HTTPException(status_code=502, detail="未识别到有效测试点，请补充需求描述后重试")
    # 模型输出只作为初稿，落库/返前端前必须统一模块、路径、标题、优先级等字段。
    normalized_points = _normalize_generated_test_points(response.testPoints)
    # 自动补点只基于原始需求文本中的明确信号，避免凭空制造需求外测试点。
    normalized_points = _supplement_points_on_demand(normalized_points, payload.requirementText)
    # 最终树由归一化后的测试点反推，确保 moduleTree 与 testPoints 完全一致。
    normalized_tree = _points_to_tree(normalized_points)
    need_confirm = [point.title for point in normalized_points if point.needConfirm]
    parse_summary = response.parseSummary.model_copy(
        update={
            "moduleCount": len({point.module for point in normalized_points}),
            "testPointCount": len(normalized_points),
            "needConfirmItems": need_confirm,
            "suggestions": _merge_unique(response.parseSummary.suggestions, _parse_suggestions(payload.requirementText, normalized_points)),
        }
    )
    return GenerateTestPointsResponse(moduleTree=normalized_tree, testPoints=normalized_points, parseSummary=parse_summary)


def _generate_test_cases_with_deepseek(payload: GenerateTestCasesRequest) -> GenerateTestCasesResponse:
    # 已确认测试点生成用例，要求模型不要引入需求之外的蜂鸣器、Toast、日志等。
    # selectedTestPoints 是生成边界；requirementText/sourceRequirement 是事实依据，防止模型扩写无关用例。
    if not payload.selectedTestPoints:
        raise HTTPException(status_code=400, detail="请至少选择一个测试点")
    raw = _chat_json(
        system=(
            "你是资深冰箱软件测试用例生成专家。只针对 selectedTestPoints 生成测试用例，"
            "必须参考 sourceRequirement、requirementText 和 extraRequirement。"
            "每个 selectedTestPoint 至少生成一条用例，必须覆盖该测试点核心意图。"
            "Preconditions 必须非空；Steps 和 Expected Result 必须为数组且数量一一对应。"
            "Steps 必须是可执行动作，不要写“执行测试/进行校验/观察状态/执行功能”，不要把测试点标题直接硬塞进步骤。"
            "Expected Result 必须是可验证结果，不要以“验证”开头。"
            "不要引入需求中没有提到的蜂鸣器、Toast、日志、故障码等反馈。"
            "如果模型推断了需求未说明的反馈，Status 设为“待确认”，Quality Warnings 写明“疑似引入需求外预期”。"
            "边界测试必须包含具体边界值；状态触发类用例应先构造前置状态，再执行触发动作，再观察结果。"
            "Type 按语义选择 Functionality、Exception & Boundary、Usability、Integration、Recovery、Stability、Stress & Endurance；"
            "Priority 使用 P0-High、P1-Medium、P2-Low。"
            "每条用例输出 Module、Section、Folder、Title、Type、Priority、Preconditions、Steps、Expected Result、Execution Estimate、Man-hour Estimate、Status、Quality Warnings。"
            "输出合法 JSON：顶层且仅有 cases、summary 两个键，不要把结果包在 outputSchema 或 data 里。"
        ),
        user=json.dumps(payload.model_dump(), ensure_ascii=False),
    )
    raw = _normalize_deepseek_cases_payload(raw)
    try:
        response = GenerateTestCasesResponse.model_validate(raw)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"AI 返回格式异常，请重新生成。原因：{str(exc)[:400]}",
        ) from exc
    if not response.cases:
        raise HTTPException(status_code=502, detail="测试用例生成失败，请检查 API 配置或稍后重试")
    # 生成结果会再次经过字段形态和质量检查，Quality Warnings 交给前端展示。
    validated = validateGeneratedCases(response.cases, payload.requirementText, payload.selectedTestPoints)
    summary = _normalize_summary(response.summary, validated)
    response = GenerateTestCasesResponse(cases=validated, summary=summary)
    return response


def _chat_json(system: str, user: str) -> dict:
    # DeepSeek 走 OpenAI 兼容接口，并强制 json_object，失败直接向前端抛错，不做 mock fallback。
    client = _deepseek_client()
    try:
        # response_format=json_object 可降低模型输出 Markdown 的概率，但仍需后续 JSON 解析兜底。
        response = client.chat.completions.create(
            model=settings.deepseek_model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            response_format={"type": "json_object"},
            temperature=0.2,
            max_tokens=8000,
            stream=False,
        )
    except APITimeoutError as exc:
        raise HTTPException(status_code=504, detail="DeepSeek 请求超时，请稍后重试") from exc
    except APIError as exc:
        raise HTTPException(status_code=502, detail=f"DeepSeek API 调用失败：{str(exc)[:300]}") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"DeepSeek API 调用失败：{str(exc)[:300]}") from exc
    content = response.choices[0].message.content or ""
    try:
        return json.loads(content)
    except json.JSONDecodeError as exc:
        tail = content.replace("\n", " ").strip()
        if len(tail) > 180:
            tail = "…" + tail[-180:]
        logger.warning("DeepSeek JSON parse failed: %s; content_length=%s; tail=%s", exc, len(content), tail)
        raise HTTPException(
            status_code=502,
            detail=f"AI 返回不是合法 JSON（可能被截断或混入了说明文字）。解析错误：{str(exc)}。末尾片段：{tail}",
        ) from exc


def _build_points(text: str, extra: str) -> list[GeneratedTestPoint]:
    # Mock/兜底生成：按关键词和规则启发式构造测试点，保证无模型时可演示流程。
    # Mock 模式也尽量按真实业务规则拆点，方便本地验证两阶段流程和页面状态。
    source = "\n".join(item for item in [text, extra] if item)
    if _is_display_screen_control(source):
        return _display_screen_points(source)
    primary = _primary_module(source)
    sections = _sections(source, primary)
    points: list[GeneratedTestPoint] = []
    for section, titles in sections.items():
        for title in titles:
            dimension = _dimension(title)
            scenario = _scenario(title)
            group = _dimension_to_group(dimension)
            folder = f"{primary} > {section} > {group}"
            points.append(
                GeneratedTestPoint(
                    id=f"TP-{len(points) + 1:03d}",
                    module=primary,
                    section=section,
                    group=group,
                    folder=folder,
                    title=title,
                    dimension=dimension,
                    designMethod=_infer_design_method(title, dimension),
                    description=f"验证{title}是否符合需求描述",
                    briefPrecondition=_brief_precondition(title),
                    briefAction=_brief_action(title),
                    briefExpected=_brief_expected(title),
                    suggestedType=_case_type(title),
                    suggestedPriority=_priority(title),
                    sourceRequirement=_source_fragment(source, title),
                    needConfirm=_need_confirm(source, title),
                    confirmNote="需求中存在未明确阈值、文案或状态规则，请确认" if _need_confirm(source, title) else "",
                    selected=True,
                )
            )
    if not points:
        points.append(
            GeneratedTestPoint(
                id="TP-001",
                module=primary,
                section="功能校验",
                folder=f"{primary} > 功能校验 > 正常功能",
                title=f"{primary}功能校验",
                designMethod="功能路径测试",
                sourceRequirement=source[:300],
                selected=True,
            )
        )
    return points


def _is_display_screen_control(text: str) -> bool:
    return bool(re.search(r"显示屏|屏幕|显示板", text) and re.search(r"点亮|熄灭|亮屏|灭屏|无按键|开门|按键", text))


_DIMENSION_TO_GROUP: dict[str, str] = {
    "正常功能": "基本功能",
    "边界测试": "时间边界测试",
    "异常/无效操作": "异常/无效操作",
    "异常/边界": "异常/无效操作",
    "状态保持": "状态保持",
    "同步一致性": "同步一致性",
    "UI文案": "UI文案",
    "权限/锁定": "权限/锁定",
}

_DIMENSION_LIKE: frozenset[str] = frozenset(_DIMENSION_TO_GROUP.keys()) | frozenset({"功能校验", "规格功能", "正常场景"})


def _dimension_to_group(dimension: str) -> str:
    return _DIMENSION_TO_GROUP.get(dimension.strip(), dimension.strip() or "基本功能")


def _is_dimension_value(value: str) -> bool:
    return value.strip() in _DIMENSION_LIKE


def _merge_unique(*groups: list[str]) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for group in groups:
        for item in group or []:
            text = str(item).strip()
            if text and text not in seen:
                seen.add(text)
                result.append(text)
    return result[:8]


def _infer_design_method(title: str, dimension: str | None = None) -> str:
    text = f"{title} {dimension or ''}"
    if re.search(r"边界|不足|超过|恰好|阈值|\d+\s*(秒|分钟|分|℃|度|次)", text):
        return "边界值分析"
    if re.search(r"无效|提前|中断|取消|快速|重复点击|短按|松开|断电|断网|OTA", text):
        return "错误推测法"
    if re.search(r"锁定|解锁|点亮|熄灭|开启|关闭|在线|离线|状态|保持|迁移", text):
        return "状态迁移测试"
    if re.search(r"同步|一致|App|APP|插件|显示板|设备本体|小爱|自动化|回显", text):
        return "多端一致性"
    if re.search(r"图标|文案|标题|按钮|指示灯|显示|UI", text):
        return "UI/文案/图标检查"
    if re.search(r"反复|频繁|长时间|稳定|可靠", text):
        return "可靠性/稳定性"
    if re.search(r"组合|多个条件|同时|且|或|判定", text):
        return "条件组合/判定表"
    if re.search(r"无效|不可操作|有效|可操作", text):
        return "等价类划分"
    return "功能路径测试"


def _display_screen_points(source: str) -> list[GeneratedTestPoint]:
    # Mock 模式：显示屏点亮/熄灭控制示例拆点。
    # section = 业务功能分组，group = 测试场景分组（由 dimension 推导），dimension 只作 Tag。
    rows = [
        ("自动熄灭", "基本功能", "门关闭且3分钟内无按键操作，显示屏自动熄灭", "正常功能",
         "冰箱门处于关闭状态，显示屏处于点亮状态", "3分钟内不进行任何按键操作", "显示屏自动熄灭",
         "Functionality", "P1-Medium"),
        ("自动熄灭", "时间边界测试", "门关闭，2分59秒无按键操作，显示屏不熄灭", "边界测试",
         "冰箱门处于关闭状态，显示屏处于点亮状态", "等待2分59秒不进行任何按键操作", "显示屏保持点亮，不熄灭",
         "Exception & Boundary", "P0-High"),
        ("自动熄灭", "时间边界测试", "门关闭，3分钟0秒无按键操作，显示屏熄灭", "边界测试",
         "冰箱门处于关闭状态，显示屏处于点亮状态", "等待恰好3分钟不进行任何按键操作", "显示屏自动熄灭",
         "Exception & Boundary", "P0-High"),
        ("自动熄灭", "时间边界测试", "门关闭，3分1秒无按键操作，显示屏保持熄灭", "边界测试",
         "冰箱门处于关闭状态，显示屏处于熄灭状态", "在3分钟熄灭后继续等待1秒，不进行操作", "显示屏保持熄灭状态",
         "Exception & Boundary", "P0-High"),
        ("手动点亮", "基本功能", "显示屏熄灭时打开冰箱门，显示屏点亮", "正常功能",
         "显示屏处于熄灭状态", "打开冰箱门", "显示屏点亮",
         "Functionality", "P1-Medium"),
        ("手动点亮", "基本功能", "显示屏熄灭时按下任一按键，显示屏点亮", "正常功能",
         "显示屏处于熄灭状态", "按下任一按键", "显示屏点亮",
         "Functionality", "P1-Medium"),
        ("状态保持", "异常/无效操作", "显示屏点亮状态下，开门或按键不重复触发点亮", "状态保持",
         "显示屏已经处于点亮状态", "按下任一按键或打开冰箱门",
         "显示屏保持点亮，不重复触发点亮动作，不出现异常闪烁",
         "Stability", "P1-Medium"),
        ("异常/无效", "异常/无效操作", "门未关闭时即使无按键操作也不应自动熄灭", "异常/无效操作",
         "冰箱门处于打开状态，显示屏处于点亮状态", "等待超过3分钟且无按键操作",
         "显示屏不因门关闭无按键3分钟规则触发熄灭",
         "Exception & Boundary", "P0-High"),
    ]
    points: list[GeneratedTestPoint] = []
    for index, (section, group, title, dimension, pre, action, expected, case_type, priority) in enumerate(rows, start=1):
        folder = f"显示板 > {section} > {group}"
        points.append(
            GeneratedTestPoint(
                id=f"TP-{index:03d}",
                module="显示板",
                section=section,
                group=group,
                folder=folder,
                title=title,
                dimension=dimension,
                designMethod=_infer_design_method(title, dimension),
                description=f"验证{pre}时，执行“{action}”后是否满足预期。",
                briefPrecondition=pre,
                briefAction=action,
                briefExpected=expected,
                suggestedType=case_type,
                suggestedPriority=priority,
                sourceRequirement=_source_fragment(source, title),
                selected=True,
            )
        )
    return points

def _primary_module(text: str) -> str:
    if _is_display_screen_control(text):
        return "显示屏控制"
    candidates = ["冰箱服务", "假期模式", "显示板", "OTA", "自动制冰机", "NFC板", "冷藏冷冻室灯", "强力制冷", "强力轻音", "食材管理", "峰谷用电", "灵云轻音", "灵云节能", "离子净化"]
    for item in candidates:
        if item in text:
            if item in {"强力制冷", "强力轻音"}:
                return "冰箱服务"
            return item
    if re.search(r"显示板|面板|按键|组合键|解锁|锁定|WiFi灯", text):
        return "显示板"
    if re.search(r"升级|版本|固件包|回滚", text, re.I):
        return "OTA"
    return "需求功能"


def _sections(text: str, primary: str) -> dict[str, list[str]]:
    result: dict[str, list[str]] = defaultdict(list)
    if primary == "冰箱服务":
        if re.search(r"详情页|返回|个性化调节|制冷效果调节|运行噪音调节|标题|ICON|图标", text):
            result["详情页"].extend(["冰箱服务详情页 UI 文案和图标检查", "点击返回 ICON 返回插件主页", "点击制冷效果调节进入二级页", "点击运行噪音调节进入二级页"])
        if "强力制冷" in text or "制冷效果" in text:
            result["强力制冷"].extend(_feature_points("强力制冷", text))
        if "强力轻音" in text or "运行噪音" in text:
            result["强力轻音"].extend(_feature_points("强力轻音", text))
    elif primary == "假期模式":
        result["插件"].extend(["假期模式插件入口展示检查", "假期模式开启功能校验", "假期模式关闭功能校验", "假期模式状态保持检查"])
        if re.search(r"显示板|面板|组合键", text):
            result["显示板"].extend(["显示板进入假期模式校验", "显示板假期模式状态显示检查"])
    elif primary == "显示板":
        if re.search(r"解锁|锁定|上锁", text):
            result["解锁/上锁"].extend(["显示板组合键解锁校验", "锁定态操作无效校验", "解锁后操作生效校验"])
        if re.search(r"调温|温度", text):
            result["调温"].extend(["显示板调温功能校验", "锁定态调温无效操作校验"])
        if not result:
            result["显示交互"].extend(["显示板 UI 文案和图标检查", "显示板按键反馈校验"])
    elif primary == "OTA":
        result["升级异常"].extend(["OTA升级失败提示校验", "OTA升级中断恢复校验"])
        result["升级后功能回归"].append("OTA升级后核心功能回归验证")
    elif primary == "自动制冰机":
        result["缺水提醒"].extend(["自动制冰机缺水提醒校验", "缺水恢复后制冰功能校验"])
    else:
        result["功能校验"].extend([f"{primary}默认状态检查", f"{primary}开启功能校验", f"{primary}关闭功能校验"])
        if re.search(r"断网|断电|OTA|恢复出厂", text):
            result["异常恢复"].extend([f"{primary}断网恢复校验", f"{primary}断电不记忆校验"])
    return result


def _feature_points(name: str, text: str) -> list[str]:
    points = [f"{name}默认关闭状态检查", f"{name}开启功能校验", f"{name}关闭功能校验"]
    if "断电" in text:
        points.append(f"{name}断电不记忆")
    if "断网" in text:
        points.append(f"{name}断网超过3小时自动退出")
    if "恢复出厂" in text:
        points.append(f"恢复出厂设置后{name}恢复默认关闭")
    if "OTA" in text:
        points.append(f"OTA后{name}恢复默认关闭")
    return points


def _leaf_node_name(point: GeneratedTestPoint) -> str:
    title = (point.title or "").strip() or "未命名测试点"
    expected = (point.briefExpected or "").strip()
    if expected:
        return f"{title}：{expected}"
    return title


def _group_sections_to_tree(sections_map: dict[str, list[GeneratedTestPoint]]) -> list[TreeNode]:
    """Build section > group > leaf sub-tree nodes."""
    result: list[TreeNode] = []
    for section, pts in sections_map.items():
        groups: dict[str, list[GeneratedTestPoint]] = defaultdict(list)
        for pt in pts:
            g = pt.group.strip() if pt.group.strip() else _dimension_to_group(pt.dimension)
            groups[g].append(pt)
        if len(groups) == 1 and next(iter(groups)) in {"基本功能", section}:
            children = [TreeNode(name=_leaf_node_name(p)) for p in pts]
        else:
            children = [
                TreeNode(name=g, children=[TreeNode(name=_leaf_node_name(p)) for p in g_pts])
                for g, g_pts in groups.items()
            ]
        result.append(TreeNode(name=section, children=children))
    return result


def _points_to_tree(points: list[GeneratedTestPoint]) -> TreeNode:
    # root > module > section > group > leaf；dimension/designMethod 只作为标签，不进入业务路径。
    modules: dict[str, dict[str, list[GeneratedTestPoint]]] = defaultdict(lambda: defaultdict(list))
    for point in points:
        modules[point.module][point.section].append(point)
    return TreeNode(
        name="冰箱软件测试点",
        children=[
            TreeNode(name=module, children=_group_sections_to_tree(dict(sections)))
            for module, sections in modules.items()
        ],
    )

def _point_to_case(point: GeneratedTestPoint, index: int) -> dict:
    # 每个测试点至少生成一条用例，Steps 与 Expected Result 在这里保持数组长度一致。
    steps = _steps(point)
    expected = _expected(point, steps)
    warnings = _validate_case_text(point, steps, expected)
    return {
        "id": f"TC-{index:03d}",
        "Module": point.module,
        "Section": point.section,
        "Folder": point.folder,
        "Title": point.title.replace("检查", "校验"),
        "Type": point.suggestedType,
        "Priority": point.suggestedPriority,
        "Preconditions": _preconditions(point),
        "Steps": steps,
        "Expected Result": expected,
        "Execution Estimate": "3m",
        "Man-hour Estimate": "3m",
        "Status": "待确认" if warnings else "已生成",
        "Quality Warnings": warnings,
        "qualityWarnings": warnings,
    }


def _normalize_generated_test_points(points: list[GeneratedTestPoint]) -> list[GeneratedTestPoint]:
    normalized: list[GeneratedTestPoint] = []
    for point in points:
        module = _normalize_primary_module(point.module)
        section = (point.section or "功能校验").strip()
        # If section looks like a dimension value, demote it to group and use generic business section
        if _is_dimension_value(section):
            group = _dimension_to_group(section)
            section = "功能校验"
        else:
            group = point.group.strip() if point.group.strip() else _dimension_to_group(point.dimension)
        folder = _normalize_folder(point.folder, module, section, group)
        normalized.append(
            point.model_copy(
                update={
                    "module": module,
                    "section": section,
                    "group": group,
                    "folder": folder,
                    "title": _normalize_title(point.title),
                    "designMethod": point.designMethod or _infer_design_method(point.title, point.dimension),
                    "suggestedType": _normalize_case_type(point.suggestedType or _case_type(point.title)),
                    "suggestedPriority": _normalize_priority(point.suggestedPriority or _priority(point.title)),
                }
            )
        )
    return normalized


def _normalize_primary_module(module: str) -> str:
    value = (module or "").strip()
    if value in {"冰箱软件测试点", "测试点", "需求功能"}:
        return "未识别模块"
    if re.search(r"显示屏.*(点亮|熄灭|亮屏|灭屏).*控制", value):
        return "显示屏控制"
    if re.search(r"显示屏", value) and re.search(r"控制", value):
        return "显示屏控制"
    return value or "未识别模块"


def _normalize_folder(folder: str, module: str, section: str, group: str = "") -> str:
    parts = [item.strip() for item in (folder or "").split(">") if item.strip()]
    if not parts:
        base = f"{module} > {section}"
        return f"{base} > {group}" if group and group != section else base
    parts[0] = _normalize_primary_module(parts[0])
    if len(parts) == 1:
        parts.append(section)
    if len(parts) == 2 and group and group not in parts:
        parts.append(group)
    return " > ".join(parts)


def _normalize_title(title: str) -> str:
    text = (title or "").strip()
    if text in {"测试点", "测试场景", "功能测试", "功能校验", "正常功能", "边界测试"}:
        return "未命名测试点"
    return text or "未命名测试点"


def _extract_time_thresholds(text: str) -> list[TimeThreshold]:
    thresholds: list[TimeThreshold] = []
    seen: set[str] = set()
    for number, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(秒钟|秒|分钟|分|min|s)", text, flags=re.I):
        raw_unit = "秒" if unit.lower() in {"s", "秒钟", "秒"} else "分钟" if unit.lower() in {"min", "分钟", "分"} else unit
        value = float(number)
        raw_number = str(int(value)) if value.is_integer() else str(value)
        raw = f"{raw_number}{raw_unit}"
        key = f"{raw_number}:{raw_unit}"
        if key not in seen:
            seen.add(key)
            thresholds.append(TimeThreshold(raw=raw, value=value, unit=raw_unit))
    return thresholds[:4]


def _format_threshold_value(value: float, unit: str) -> str:
    number = str(int(value)) if float(value).is_integer() else f"{value:.1f}".rstrip("0").rstrip(".")
    return f"{number}{unit}"


def _boundary_values(threshold: TimeThreshold) -> tuple[str, str, str]:
    delta = 0.1 if threshold.unit == "秒" and threshold.value <= 30 else 1
    under = max(0, threshold.value - delta)
    over = threshold.value + delta
    return (
        _format_threshold_value(under, threshold.unit),
        _format_threshold_value(threshold.value, threshold.unit),
        _format_threshold_value(over, threshold.unit),
    )


def _threshold_section(text: str, raw: str) -> str:
    if _threshold_is_long_press(text, raw):
        return "长按触发"
    if _threshold_is_no_operation(text, raw):
        return "自动触发"
    return f"{raw}阈值"


def _threshold_context(text: str, raw: str) -> str:
    lines = [line.strip() for line in re.split(r"[\n；;。]", text) if line.strip()]
    for line in lines:
        if raw in line:
            return line
    return text


def _threshold_is_long_press(text: str, raw: str) -> bool:
    context = _threshold_context(text, raw)
    return bool(re.search(r"长按|持续按住|按住", context) and not re.search(r"无操作|无按键|未操作|不操作", context))


def _threshold_is_no_operation(text: str, raw: str) -> bool:
    context = _threshold_context(text, raw)
    return bool(re.search(r"无操作|无按键|未操作|不操作|自动锁定|自动熄灭|超时", context))


def _supplement_points_on_demand(points: list[GeneratedTestPoint], requirement_text: str) -> list[GeneratedTestPoint]:
    # 根据需求文本补充边界、异常、同步等高价值测试点，避免只生成主流程。
    # 只在需求文本出现对应信号时补点：阈值/边界、状态保持、无效条件，不做强制凑维度。
    if not points:
        return points
    text = requirement_text or ""
    existing_titles = {point.title for point in points}
    next_index = len(points) + 1

    def append_point(section: str, title: str, dimension: str, pre: str, action: str, expected: str, source_requirement: str, design_method: str | None = None, need_confirm: bool = False, confirm_note: str = ""):
        nonlocal next_index
        if title in existing_titles:
            return
        base_module = points[0].module
        points.append(
            GeneratedTestPoint(
                id=f"TP-{next_index:03d}",
                module=base_module,
                section=section,
                group=_dimension_to_group(dimension),
                folder=f"{base_module} > {section} > {_dimension_to_group(dimension)}",
                title=title,
                dimension=dimension,
                designMethod=design_method or _infer_design_method(title, dimension),
                description=f"验证{pre}时，执行“{action}”后系统表现是否符合预期。",
                briefPrecondition=pre,
                briefAction=action,
                briefExpected=expected,
                suggestedType="Exception & Boundary" if "边界" in dimension or "异常" in dimension else "Functionality",
                suggestedPriority="P0-High" if "边界" in dimension or "异常" in dimension else "P1-Medium",
                sourceRequirement=source_requirement[:500],
                needConfirm=need_confirm,
                confirmNote=confirm_note,
                selected=True,
            )
        )
        existing_titles.add(title)
        next_index += 1

    thresholds = _extract_time_thresholds(text)
    has_time_threshold = bool(thresholds)
    has_auto_rule = bool(re.search(r"自动|若|如果|当|则|满足.*条件", text))
    has_invalid_condition = bool(re.search(r"未|不应|否则|仅当|才|无效", text))
    has_state_trigger = bool(re.search(r"熄灭时|点亮时|状态下|锁定|解锁|开启|关闭|触发", text))
    has_long_press = bool(re.search(r"长按|持续按住|按住", text))
    has_no_operation = bool(re.search(r"无操作|无按键|未操作|不操作", text))

    if has_time_threshold and (has_auto_rule or has_long_press or has_no_operation):
        for threshold in thresholds:
            source_line = _source_fragment(text, threshold.raw)
            threshold_is_long_press = _threshold_is_long_press(text, threshold.raw)
            threshold_is_no_operation = _threshold_is_no_operation(text, threshold.raw)
            section = _threshold_section(text, threshold.raw)
            under, at_value, over = _boundary_values(threshold)
            action_name = "持续按住目标按键" if threshold_is_long_press else "保持无操作计时" if threshold_is_no_operation else "保持触发条件"
            append_point(
                section=section,
                title=f"{threshold.raw}边界：不足{threshold.raw}不触发目标状态",
                dimension="边界测试",
                pre="系统处于可触发目标规则的前置状态",
                action=f"{action_name}至{under}",
                expected="系统不进入目标状态，不触发超时或长按结果",
                source_requirement=source_line,
                design_method="边界值分析",
            )
            append_point(
                section=section,
                title=f"{threshold.raw}边界：达到{threshold.raw}触发目标状态",
                dimension="边界测试",
                pre="系统处于可触发目标规则的前置状态",
                action=f"{action_name}至{at_value}",
                expected="系统按规格进入目标状态或触发目标结果",
                source_requirement=source_line,
                design_method="边界值分析",
            )
            append_point(
                section=section,
                title=f"{threshold.raw}边界：超过{threshold.raw}保持目标状态",
                dimension="边界测试",
                pre="系统已达到目标触发条件",
                action=f"{action_name}至{over}",
                expected="系统保持目标状态，不重复触发异常动作",
                source_requirement=source_line,
                design_method="边界值分析",
            )
            if threshold_is_long_press:
                append_point(
                    section=section,
                    title=f"长按超过{threshold.raw}后不应重复切换状态",
                    dimension="状态保持",
                    pre="系统处于可通过长按切换的状态",
                    action=f"持续按住目标按键超过{threshold.raw}并继续保持",
                    expected="系统只按规格完成一次状态切换，不出现反复切换",
                    source_requirement=source_line,
                    design_method="状态迁移测试",
                )

    if has_state_trigger and not any("状态保持" in point.dimension or "状态保持" in point.section for point in points):
        source_line = _source_fragment(text, "状态 保持")
        append_point(
            section="状态保持",
            title="已满足目标状态时重复触发不应产生重复动作",
            dimension="状态保持",
            pre="系统已处于目标状态",
            action="重复执行触发动作",
            expected="系统状态保持稳定，不重复触发异常动作",
            source_requirement=source_line,
            design_method="状态迁移测试",
        )

    if has_invalid_condition and not any("异常/无效操作" in point.dimension for point in points):
        source_line = _source_fragment(text, "不应 无效")
        append_point(
            section="异常/边界",
            title="不满足规则前置时不应触发目标行为",
            dimension="异常/无效操作",
            pre="故意构造为不满足规则前置条件",
            action="执行与主流程相同触发动作",
            expected="系统不触发主流程目标行为",
            source_requirement=source_line,
            design_method="错误推测法",
        )

    if has_long_press:
        source_line = _source_fragment(text, "长按 中断")
        append_point(
            section="中断/无效操作",
            title="长按过程中提前松开不应触发目标状态",
            dimension="异常/无效操作",
            pre="系统处于可长按触发的前置状态",
            action="按住目标按键但在达到阈值前提前松开",
            expected="系统不进入目标状态，保持原状态",
            source_requirement=source_line,
            design_method="错误推测法",
        )
        append_point(
            section="中断/无效操作",
            title="短按或快速重复点击不应触发长按结果",
            dimension="异常/无效操作",
            pre="系统处于可长按触发的前置状态",
            action="短按目标按键或快速重复点击目标按键",
            expected="系统不按长按规则切换状态",
            source_requirement=source_line,
            design_method="等价类划分",
        )

    if has_no_operation:
        source_line = _source_fragment(text, "无操作 计时")
        append_point(
            section="计时重置",
            title="无操作计时过程中发生按键操作后重新计时",
            dimension="状态保持",
            pre="系统处于无操作计时规则的前置状态",
            action="无操作计时未达到阈值前执行一次有效按键操作",
            expected="无操作计时被重置，系统不提前进入目标状态",
            source_requirement=source_line,
            design_method="状态迁移测试",
        )

    return points


def _preconditions(point: GeneratedTestPoint) -> list[str]:
    title = point.title
    brief = (point.briefPrecondition or "").strip()
    context = f"{title} {point.folder} {brief}"
    is_display = bool(re.search(r"显示屏|显示板|按键|熄灭|点亮", context))

    if is_display:
        base = ["冰箱已上电，显示板工作正常", "设备处于正常运行状态"]
        # Door state
        if re.search(r"门.*关|关.*门|门关闭", context):
            base.append("冰箱门处于关闭状态")
        elif re.search(r"门.*开|开.*门|门打开|门未关", context):
            base.append("冰箱门处于打开状态")
        # Display state — infer start state from expected outcome
        if re.search(r"熄灭状态|处于熄灭|灭屏状态", context) or re.search(r"点亮", title) and re.search(r"熄灭", brief):
            base.append("显示屏处于熄灭状态")
        elif re.search(r"点亮状态|处于点亮|亮屏状态", context) or (re.search(r"熄灭", title) and not re.search(r"不熄灭", title)):
            base.append("显示屏处于点亮状态")
        # Override with parsed brief if it adds more specific conditions
        if brief and brief not in " ".join(base):
            brief_parts = [p.strip() for p in re.split(r"[，,；;]", brief) if p.strip() and p.strip() not in base]
            base.extend(brief_parts)
        return base

    if brief:
        parts = [p.strip() for p in re.split(r"[，,；;]", brief) if p.strip()]
        return parts if len(parts) > 1 else [brief]
    if re.search(r"OTA|升级", title):
        return ["设备已上电并联网", "当前版本满足升级前置条件"]
    if re.search(r"显示板|组合键|锁定|解锁|调温", title + point.folder):
        return ["冰箱已上电", "显示板工作正常"]
    if re.search(r"断网|网络", title):
        return ["冰箱已联网，APP 已绑定", "目标功能处于正常开启状态"]
    if re.search(r"断电", title):
        return ["冰箱正常运行，目标功能已开启", "电源可正常断开并重启"]
    return ["冰箱已上电并联网", "已进入对应功能页面"]


def _brief_precondition(title: str) -> str:
    if "断网" in title:
        return "设备联网且目标功能已开启"
    if "断电" in title:
        return "目标功能已开启"
    if "默认" in title:
        return "设备恢复默认配置或首次进入功能页面"
    return "设备处于可测试状态"


def _brief_action(title: str) -> str:
    if "断网" in title:
        return "断开网络并保持到规格要求时间"
    if "断电" in title:
        return "断电后重新上电"
    if "开启" in title:
        return "打开目标功能开关"
    if "关闭" in title:
        return "关闭目标功能开关"
    return "按测试点描述触发对应操作"


def _brief_expected(title: str) -> str:
    if "断网" in title:
        return "功能按规格自动退出或保持待确认状态"
    if "断电" in title:
        return "重新上电后状态符合不记忆规则"
    if "默认" in title:
        return "默认状态符合规格要求"
    if "开启" in title:
        return "功能开启成功"
    if "关闭" in title:
        return "功能关闭成功"
    return "系统状态符合规格要求"


def _steps(point: GeneratedTestPoint) -> list[str]:
    title = point.title
    if point.module == "显示屏控制":
        if "按任一按键点亮" in title:
            return ["确认显示板处于正常显示状态", "在显示屏熄灭状态下按下任一按键", "观察显示屏状态"]
        if "开门点亮" in title:
            return ["确认显示屏处于熄灭状态", "打开冰箱门", "观察显示屏状态"]
        if "边界时间" in title:
            return ["确认冰箱门关闭且显示屏处于点亮状态", "分别等待2分59秒、3分、3分01秒且不进行按键操作", "观察各时间点显示屏状态"]
        if "不重复点亮" in title:
            return ["确认显示屏已经处于点亮状态", "按下任一按键或打开冰箱门", "观察显示屏是否闪烁或重复触发"]
        if "门未关闭" in title:
            return ["保持冰箱门打开且显示屏处于点亮状态", "等待超过3分钟且不进行按键操作", "观察显示屏状态"]
        if "熄灭" in title:
            return ["确认冰箱门关闭且显示屏处于点亮状态", "保持3分钟内无任何按键操作", "观察显示屏状态"]
    if point.briefAction:
        return ["确认测试前置条件已满足", point.briefAction, "检查设备、显示板或 App 的实际状态"]
    if "返回" in title:
        return ["进入冰箱服务详情页", "点击页面左上角返回 ICON"]
    if "进入" in title:
        return ["进入冰箱服务详情页", f"点击{title.replace('点击', '').replace('进入二级页', '')}入口"]
    if "断网" in title:
        return ["开启目标功能", "断开网络并保持超过规格要求时间", "恢复网络并重新进入功能页面"]
    if "断电" in title:
        return ["开启目标功能", "断开冰箱电源", "重新上电后进入功能页面查看状态"]
    if "OTA" in title or "升级" in title:
        return ["触发 OTA 升级或升级异常条件", "等待升级流程结束", "检查版本和核心功能状态"]
    return ["进入对应功能页面或构造对应设备状态", _action_from_title(title), "检查 App、设备或显示板状态是否符合规格"]


def _expected(point: GeneratedTestPoint, steps: list[str]) -> list[str]:
    suffix = "（待确认）" if point.needConfirm else ""
    if point.module == "显示屏控制":
        title = point.title
        if "按任一按键点亮" in title:
            return ["显示板处于可操作状态", "按键操作被系统接收", "显示屏点亮"]
        if "开门点亮" in title:
            return ["显示屏保持熄灭且设备状态正常", "开门动作被系统接收", "显示屏点亮"]
        if "边界时间" in title:
            return ["显示屏处于点亮状态", "2分59秒不熄灭，达到3分钟后熄灭，3分01秒保持熄灭", "显示屏状态符合边界规则"]
        if "不重复点亮" in title:
            return ["显示屏处于点亮状态", "系统不重复触发点亮动作", "显示屏保持点亮且不出现异常闪烁"]
        if "门未关闭" in title:
            return ["冰箱门保持打开且显示屏点亮", "不触发门关闭无按键3分钟规则", "显示屏保持点亮"]
        if "熄灭" in title:
            return ["显示屏处于点亮状态", "满足门关闭且3分钟无按键操作条件", "显示屏自动熄灭"]
    if point.briefExpected:
        if len(steps) == 1:
            return [f"{point.briefExpected}{suffix}"]
        return ["前置条件满足", "触发动作被系统接收", f"{point.briefExpected}{suffix}"][: len(steps)]
    return [f"步骤{index + 1}执行结果符合规格要求{suffix}" for index, _ in enumerate(steps)]


def _action_from_title(title: str) -> str:
    text = title.strip()
    if re.search(r"提前松开", text):
        return "按住目标按键并在达到规格阈值前松开"
    if re.search(r"快速|短按|重复点击", text):
        return "短按或快速重复点击目标按键"
    if re.search(r"长按|按住", text):
        return "持续按住目标按键至测试点要求的时间"
    if re.search(r"无操作|无按键", text):
        return "保持无操作状态至测试点要求的时间"
    if re.search(r"打开|开启", text):
        return "执行打开或开启目标功能的操作"
    if re.search(r"关闭|退出", text):
        return "执行关闭或退出目标功能的操作"
    if re.search(r"切换|进入|解锁|锁定", text):
        return "按规格执行状态切换操作"
    if re.search(r"图标|文案|显示", text):
        return "查看对应页面、图标或显示区域"
    return "按规格执行对应的用户操作或设备状态触发"


def _validate_case_text(point: GeneratedTestPoint, steps: list[str], expected: list[str]) -> list[str]:
    # 质量检查只打标不阻断展示；前端用 qualityWarnings 标出“待确认”。
    warnings: list[str] = []
    if len(steps) != len(expected):
        warnings.append("操作步骤与预期结果数量不一致")
    if any(item.strip().startswith("验证") for item in expected):
        warnings.append("预期结果存在冗余验证表述")
    if any(re.search(r"执行.*测试|进行.*校验", item) for item in steps):
        warnings.append("操作步骤不够具体")
    source = point.sourceRequirement or ""
    for word in ["蜂鸣器", "Toast", "日志", "故障码"]:
        if any(word in item for item in steps + expected) and word not in source:
            warnings.append("疑似引入需求外预期")
            break
    return warnings


def validateGeneratedCases(cases: Any, requirement_text: str = "", selected_points: list[GeneratedTestPoint] | None = None) -> list[dict]:
    # 后端最后一道用例质量门：修正字段形态、标记风险，不直接丢弃模型结果。
    # 质量检查只打标不阻断展示；前端据此显示“待确认”状态。
    if not isinstance(cases, list):
        return []
    selected_points = selected_points or []
    source_map = {point.title: point.sourceRequirement for point in selected_points}
    brief_pre_map = {point.title: point for point in selected_points}
    source_text = f"{requirement_text}\n" + "\n".join(item for item in source_map.values() if item)
    validated: list[dict] = []
    for index, raw_case in enumerate(cases, start=1):
        row = _normalize_case_row_shape(raw_case)
        title = Stringy(row.get("Title")) or f"测试用例{index}"
        steps = _coerce_to_list(row.get("Steps"))
        expected = _coerce_to_list(row.get("Expected Result"))
        preconditions = _coerce_to_list(row.get("Preconditions"))
        warnings: list[str] = []
        if not title:
            warnings.append("缺少用例标题")
        if not steps:
            warnings.append("缺少操作步骤")
        if not expected:
            warnings.append("缺少预期结果")
        if not preconditions:
            warnings.append("缺少前置条件")
            src = brief_pre_map.get(title) or (selected_points[index - 1] if index - 1 < len(selected_points) else None)
            preconditions = _preconditions(src) if src else ["冰箱已上电并联网", "已进入对应功能页面"]
        if len(steps) != len(expected):
            warnings.append("操作步骤与预期结果数量不一致")
        if any(item.strip().startswith("验证") for item in expected):
            warnings.append("预期结果存在冗余验证表述")
        if _has_generic_steps(steps):
            warnings.append("操作步骤不够具体")
        if _is_boundary_case(row, title, selected_points, index) and not _contains_concrete_boundary_value(steps + expected + [title]):
            warnings.append("边界测试缺少具体边界值")
        case_source = Stringy(row.get("sourceRequirement")) or source_map.get(title) or source_text
        if _contains_outside_requirement_words(steps + expected, case_source):
            warnings.append("疑似引入需求外预期")
        normalized = dict(row)
        normalized["Title"] = title
        normalized["Steps"] = steps
        normalized["Expected Result"] = expected
        normalized["Preconditions"] = preconditions
        normalized["Type"] = _normalize_case_type(Stringy(normalized.get("Type") or _case_type(title)))
        normalized["Priority"] = _normalize_priority(Stringy(normalized.get("Priority") or _priority(title)))
        merged_warnings = [item for item in (row.get("qualityWarnings") if isinstance(row.get("qualityWarnings"), list) else []) if Stringy(item)]
        merged_warnings.extend([item for item in (row.get("Quality Warnings") if isinstance(row.get("Quality Warnings"), list) else []) if Stringy(item)])
        merged_warnings.extend(warnings)
        normalized["qualityWarnings"] = sorted(set(Stringy(item) for item in merged_warnings if Stringy(item)))
        normalized_status = "待确认" if normalized["qualityWarnings"] else Stringy(row.get("Status") or row.get("status")) or "已生成"
        normalized.pop("status", None)
        normalized["Status"] = normalized_status
        normalized["Quality Warnings"] = normalized["qualityWarnings"]
        validated.append(normalized)
    return validated


def _normalize_summary(summary: dict | str | None, cases: list[dict]) -> dict:
    case_count = len(cases)
    need_confirm_count = sum(1 for item in cases if Stringy(item.get("Status")) == "待确认")
    default_message = f"测试用例生成成功，共生成 {case_count} 条用例"
    if isinstance(summary, str):
        return {
            "caseCount": case_count,
            "needConfirmCount": need_confirm_count,
            "message": summary.strip() or default_message,
        }
    if isinstance(summary, dict):
        message = Stringy(summary.get("message")) or default_message
        if re.search(r"\d+\s*条", message) and str(case_count) not in message:
            message = default_message
        return {
            "caseCount": case_count,
            "needConfirmCount": need_confirm_count,
            "message": message,
        }
    return {"caseCount": case_count, "needConfirmCount": need_confirm_count, "message": default_message}


_LEADING_NUMBER_RE = re.compile(r"^(?:\d+[.、）)]\s*|（\d+）\s*|步骤\d+[：:]\s*|预期\d+[：:]\s*)")


def _strip_leading_number(text: str) -> str:
    return _LEADING_NUMBER_RE.sub("", text).strip()


def _coerce_to_list(value: Any) -> list[str]:
    if isinstance(value, list):
        result: list[str] = []
        for item in value:
            if isinstance(item, dict):
                text = Stringy(item.get("step") or item.get("action") or item.get("expected") or item.get("text") or item.get("content"))
            else:
                text = Stringy(item)
            text = _strip_leading_number(text)
            if text:
                result.append(text)
        return result
    text = Stringy(value)
    if not text:
        return []
    rows = [_strip_leading_number(item.strip()) for item in text.splitlines() if item.strip()]
    return [item for item in rows if item]


def _contains_outside_requirement_words(texts: list[str], source_text: str) -> bool:
    merged = " ".join(texts)
    for word in ["蜂鸣器", "Toast", "日志", "故障码"]:
        if word in merged and word not in source_text:
            return True
    return False


def _has_generic_steps(steps: list[str]) -> bool:
    patterns = [
        r"^执行.*测试$",
        r"^进行.*校验$",
        r"^观察状态$",
        r"^观察功能状态$",
        r"^执行.*功能$",
        r"按测试点描述执行",
    ]
    return any(any(re.search(pattern, step.strip()) for pattern in patterns) for step in steps)


def _contains_concrete_boundary_value(items: list[str]) -> bool:
    text = " ".join(items)
    return bool(re.search(r"\d+(?:\.\d+)?\s*(秒|秒钟|分钟|分|min|s|℃|度|次|%)", text, flags=re.I))


def _is_boundary_case(row: dict, title: str, selected_points: list[GeneratedTestPoint], index: int) -> bool:
    text = " ".join(
        [
            title,
            Stringy(row.get("Type")),
            Stringy(row.get("Folder")),
            Stringy(row.get("dimension")),
            Stringy(row.get("designMethod")),
        ]
    )
    if re.search(r"边界|阈值|Boundary", text, flags=re.I):
        return True
    point = selected_points[index - 1] if index - 1 < len(selected_points) else None
    return bool(point and re.search(r"边界|阈值|边界值分析", f"{point.title} {point.dimension} {point.designMethod}"))


def Stringy(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _normalize_case_row_shape(raw_case: Any) -> dict:
    row = raw_case if isinstance(raw_case, dict) else {}
    title = Stringy(row.get("Title") or row.get("title") or row.get("caseTitle") or row.get("name"))
    module = Stringy(row.get("Module") or row.get("module"))
    section = Stringy(row.get("Section") or row.get("section"))
    folder = Stringy(row.get("Folder") or row.get("folder") or row.get("path"))
    case_type = Stringy(row.get("Type") or row.get("type"))
    priority = Stringy(row.get("Priority") or row.get("priority"))
    preconditions = (
        row.get("Preconditions")
        if "Preconditions" in row
        else row.get("preconditions")
        if "preconditions" in row
        else row.get("precondition")
    )
    steps = row.get("Steps") if "Steps" in row else row.get("steps") if "steps" in row else row.get("actions")
    expected = (
        row.get("Expected Result")
        if "Expected Result" in row
        else row.get("expectedResult")
        if "expectedResult" in row
        else row.get("expected")
        if "expected" in row
        else row.get("expectedResults")
    )
    execution_estimate = Stringy(row.get("Execution Estimate") or row.get("executionEstimate"))
    man_hour_estimate = Stringy(row.get("Man-hour Estimate") or row.get("manHourEstimate"))
    normalized = dict(row)
    normalized["Title"] = title
    normalized["Module"] = module
    normalized["Section"] = section
    normalized["Folder"] = folder
    normalized["Type"] = case_type or "Functionality"
    normalized["Priority"] = priority or "P1-Medium"
    normalized["Preconditions"] = preconditions if preconditions is not None else []
    normalized["Steps"] = steps if steps is not None else []
    normalized["Expected Result"] = expected if expected is not None else []
    normalized["Execution Estimate"] = execution_estimate or "3m"
    normalized["Man-hour Estimate"] = man_hour_estimate or "3m"
    normalized["Status"] = Stringy(row.get("Status") or row.get("status"))
    normalized["Quality Warnings"] = row.get("Quality Warnings") or row.get("qualityWarnings") or []
    return normalized


def _dimension(title: str) -> str:
    if re.search(r"边界|2分59秒|3分01秒", title):
        return "边界测试"
    if re.search(r"无效|不应|不重复", title):
        return "异常/无效操作"
    if re.search(r"断网|断电|OTA|恢复出厂|异常|失败|无效", title):
        return "异常/边界"
    if re.search(r"同步|联动|回显", title):
        return "同步一致性"
    if re.search(r"文案|图标|标题|按钮|UI", title):
        return "UI文案"
    if re.search(r"锁定|解锁|权限", title):
        return "权限/锁定"
    if re.search(r"保持|默认", title):
        return "状态保持"
    return "正常功能"


def _case_type(title: str) -> str:
    if re.search(r"断网.*恢复|断电.*恢复|恢复|OTA后|升级后", title):
        return "Recovery"
    if re.search(r"反复|频繁|长时间|稳定|可靠", title):
        return "Stability"
    if re.search(r"断网|断电|异常|失败|无效|边界|阈值", title):
        return "Exception & Boundary"
    if re.search(r"OTA|升级后", title):
        return "Regression"
    if re.search(r"同步|联动", title):
        return "Integration"
    if re.search(r"UI|文案|图标|标题|按钮|解锁|按键", title):
        return "Usability"
    return "Functionality"


def _priority(title: str) -> str:
    if re.search(r"开启|关闭|默认|主流程|断网|断电|OTA|无效|失败", title):
        return "P0-High"
    if re.search(r"UI|文案|图标", title):
        return "P2-Low"
    return "P1-Medium"


def _normalize_case_type(value: str) -> str:
    text = (value or "").strip()
    if text in {"功能", "功能测试", "主流程", "正常功能"}:
        return "Functionality"
    if text in {"边界", "边界测试", "异常", "异常测试", "无效操作"}:
        return "Exception & Boundary"
    if text in {"可用性", "易用性", "UI", "显示"}:
        return "Usability"
    if text in {"集成", "同步", "联动"}:
        return "Integration"
    if text in {"恢复", "恢复测试"}:
        return "Recovery"
    if text in {"稳定性", "压力", "可靠性"}:
        return "Stability"
    allowed = {"Functionality", "Exception & Boundary", "Usability", "Integration", "Recovery", "Stability", "Stress & Endurance", "Regression"}
    return text if text in allowed else "Functionality"


def _normalize_priority(value: str) -> str:
    text = (value or "").strip()
    if text in {"P0", "High", "高", "高优先级", "P0 - High"}:
        return "P0-High"
    if text in {"P1", "Medium", "中", "中优先级", "P1 - Medium"}:
        return "P1-Medium"
    if text in {"P2", "Low", "低", "低优先级", "P2 - Low"}:
        return "P2-Low"
    return text if text in {"P0-High", "P1-Medium", "P2-Low"} else "P1-Medium"


def _scenario(title: str) -> str:
    if re.search(r"断网|断电|恢复出厂|OTA|升级|异常|失败", title):
        return "异常恢复"
    if re.search(r"UI|文案|图标|标题|按钮", title):
        return "UI文案"
    if re.search(r"同步|联动|回显", title):
        return "状态同步"
    if re.search(r"默认", title):
        return "默认状态"
    if re.search(r"开启|关闭|开关", title):
        return "开关控制"
    return "功能校验"


def _need_confirm(text: str, title: str) -> bool:
    if re.search(r"阈值|时间|文案|故障码", title) and not re.search(r"\d|默认|规格", text):
        return True
    return "待确认" in text


def _source_fragment(text: str, title: str) -> str:
    for line in [item.strip() for item in text.splitlines() if item.strip()]:
        if any(token in line for token in re.findall(r"[\u4e00-\u9fa5A-Za-z0-9]{2,}", title)[:3]):
            return line[:500]
    return text[:500]


def _risk_warnings(text: str, points: list[GeneratedTestPoint]) -> list[str]:
    risks: list[str] = []
    if re.search(r"阈值|温度|时间|超过|低于|高于", text) and not re.search(r"\d", text):
        risks.append("阈值缺失")
    if not re.search(r"默认|进入|退出|开启|关闭|状态", text):
        risks.append("状态条件不完整")
    if re.search(r"App|插件|显示板|面板", text) and not re.search(r"同步|一致|回显", text):
        risks.append("插件与显示板同步规则不明确")
    if re.search(r"App|联网|云端", text) and "断网" not in text:
        risks.append("App联动异常场景缺失")
    if "OTA" in text and not re.search(r"失败|中断|回滚|恢复", text):
        risks.append("OTA升级失败策略缺失")
    if re.search(r"灵云|峰谷|离子|智能", text) and not re.search(r"触发|条件|策略|阈值", text):
        risks.append("智能功能触发条件不明确")
    if any(point.needConfirm for point in points):
        risks.append("存在待确认测试点")
    return risks[:6]


def _parse_suggestions(text: str, points: list[GeneratedTestPoint]) -> list[str]:
    source = text or ""
    suggestions = ["以上测试点和测试用例基于用户提供的文字需求生成。"]
    if re.search(r"如图|图示|图标样式|凸|凹|图标", source):
        suggestions.append("图标样式、位置和点亮效果因文本表达有限，需以实际 UI 或设计稿为准。")
    if re.search(r"任一按键|其它按键|其他按键|除.*键外|任意键", source):
        suggestions.append("按键范围需根据实际产品按键布局确认，避免把不存在或不可操作按键纳入测试。")
    if re.search(r"无操作|无按键|自动进入|自动锁定|自动熄灭|超时退出", source):
        suggestions.append("自动触发的前置状态和计时重置规则需人工确认，例如从哪个状态开始计时、哪些操作会重置计时。")
    feedback_words = ["蜂鸣器", "Toast", "日志", "故障码"]
    if not any(word in source for word in feedback_words):
        suggestions.append("需求未明确蜂鸣器、Toast、日志、故障码等反馈方式时，不应作为确定预期，需人工确认后再补充。")
    if re.search(r"App|APP|插件|显示板|设备本体|小爱|自动化|同步|回显", source):
        suggestions.append("多端同步的触发时机、延迟容忍和异常网络状态需确认。")
    if re.search(r"OTA|断电|恢复出厂|重启|上电", source):
        suggestions.append("恢复后的状态保持规则需确认，例如断电、OTA 或恢复出厂后是否记忆原状态。")
    if any(point.needConfirm for point in points):
        suggestions.append("存在合理扩展但规格未明确的测试点，请在生成正式用例前确认待确认项。")
    return _merge_unique(suggestions)

