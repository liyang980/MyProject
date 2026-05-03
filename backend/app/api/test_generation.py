from __future__ import annotations

from collections import defaultdict
import json
import re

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


@router.post("/test-points/generate", response_model=GenerateTestPointsResponse)
async def generate_test_points(payload: GenerateTestPointsRequest) -> GenerateTestPointsResponse:
    # 第一阶段：需求文档 -> 测试点。DeepSeek 模式必须走真实模型，Mock 模式仅用于本地演示。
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
        ),
    )


@router.post("/test-cases/generate", response_model=GenerateTestCasesResponse)
async def generate_test_cases(payload: GenerateTestCasesRequest) -> GenerateTestCasesResponse:
    # 第二阶段：已确认测试点 -> 结构化用例。这里不从旧 tree 自动生成，避免串用历史数据。
    if _is_deepseek(payload.model):
        return _generate_test_cases_with_deepseek(payload)
    cases = [_point_to_case(point, index) for index, point in enumerate(payload.selectedTestPoints, start=1)]
    return GenerateTestCasesResponse(
        cases=cases,
        summary={
            "caseCount": len(cases),
            "needConfirmCount": sum(1 for point in payload.selectedTestPoints if point.needConfirm),
            "message": f"测试用例生成成功，共生成 {len(cases)} 条用例",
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


def _generate_test_points_with_deepseek(payload: GenerateTestPointsRequest) -> GenerateTestPointsResponse:
    # 让模型一次性返回 moduleTree/testPoints/parseSummary，前端只消费这份结构化结果。
    raw = _chat_json(
        system=(
            "你是资深冰箱软件测试专家。根据需求文档动态构建功能模块树和测试点列表。"
            "一级模块必须来自需求中的顶层功能实体，不要使用固定模块树。"
            "测试点阶段只描述测什么，不输出冗长操作步骤。"
            "输出合法 JSON，必须包含 moduleTree、testPoints、parseSummary。"
        ),
        user=json.dumps(
            {
                "requirementText": payload.requirementText,
                "extraRequirement": payload.extraRequirement,
                "outputSchema": {
                    "moduleTree": {"name": "冰箱软件测试点", "children": []},
                    "testPoints": [
                        {
                            "id": "TP-001",
                            "module": "一级模块",
                            "section": "二级模块",
                            "folder": "一级模块 > 二级模块 > 测试场景",
                            "title": "测试点标题",
                            "dimension": "正常功能",
                            "description": "测试点说明",
                            "suggestedType": "Functionality",
                            "suggestedPriority": "P1-Medium",
                    "sourceRequirement": "对应原始需求片段",
                    "briefPrecondition": "简要前置条件",
                    "briefAction": "简要触发动作",
                    "briefExpected": "简要预期结果",
                            "needConfirm": False,
                            "confirmNote": "",
                            "selected": True,
                        }
                    ],
                    "parseSummary": {"moduleCount": 0, "testPointCount": 0, "riskWarnings": [], "needConfirmItems": []},
                },
            },
            ensure_ascii=False,
        ),
    )
    try:
        response = GenerateTestPointsResponse.model_validate(raw)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 返回格式异常，请重新生成：{exc}") from exc
    if not response.moduleTree or not response.testPoints:
        raise HTTPException(status_code=502, detail="未识别到有效测试点，请补充需求描述后重试")
    return response


def _generate_test_cases_with_deepseek(payload: GenerateTestCasesRequest) -> GenerateTestCasesResponse:
    # selectedTestPoints 是生成边界；requirementText/sourceRequirement 是事实依据，防止模型扩写无关用例。
    if not payload.selectedTestPoints:
        raise HTTPException(status_code=400, detail="请至少选择一个测试点")
    raw = _chat_json(
        system=(
            "你是资深冰箱软件测试用例生成专家。只针对 selectedTestPoints 生成测试用例，"
            "必须参考 sourceRequirement、requirementText 和 extraRequirement。"
            "Steps 和 Expected Result 必须编号一一对应。"
            "不要在预期结果中使用“验证”开头；操作步骤必须是可执行动作，不要写成执行某某测试点。"
            "不要引入需求中没有提到的蜂鸣器、Toast、日志、故障码等反馈。"
            "边界测试必须覆盖边界值；状态触发类用例应先构造前置状态，再执行触发动作，再观察结果。"
            "输出合法 JSON，必须包含 cases 和 summary。"
        ),
        user=json.dumps(payload.model_dump(), ensure_ascii=False),
    )
    try:
        response = GenerateTestCasesResponse.model_validate(raw)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 返回格式异常，请重新生成：{exc}") from exc
    if not response.cases:
        raise HTTPException(status_code=502, detail="测试用例生成失败，请检查 API 配置或稍后重试")
    return response


def _chat_json(system: str, user: str) -> dict:
    # DeepSeek 走 OpenAI 兼容接口，并强制 json_object，失败直接向前端抛错，不做 mock fallback。
    client = _deepseek_client()
    try:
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
        raise HTTPException(status_code=502, detail="AI 返回格式异常，请重新生成") from exc


def _build_points(text: str, extra: str) -> list[GeneratedTestPoint]:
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
            folder = f"{primary} > {section} > {scenario}"
            points.append(
                GeneratedTestPoint(
                    id=f"TP-{len(points) + 1:03d}",
                    module=primary,
                    section=section,
                    folder=folder,
                    title=title,
                    dimension=dimension,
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
                sourceRequirement=source[:300],
                selected=True,
            )
        )
    return points


def _is_display_screen_control(text: str) -> bool:
    return bool(re.search(r"显示屏|屏幕|显示板", text) and re.search(r"点亮|熄灭|亮屏|灭屏|无按键|开门|按键", text))


def _display_screen_points(source: str) -> list[GeneratedTestPoint]:
    # 高频示例“显示屏点亮/熄灭控制”的本地演示拆点：覆盖正常、边界、状态保持和无效场景。
    rows = [
        ("自动熄灭", "门关闭状态无按键操作3分钟后显示屏熄灭", "正常功能", "冰箱门关闭，显示屏点亮", "3分钟内不进行任何按键操作", "显示屏自动熄灭", "Functionality", "P1-Medium"),
        ("自动熄灭", "门关闭状态无操作边界时间测试（2分59秒、3分、3分01秒）", "边界测试", "冰箱门关闭，显示屏点亮", "分别等待2分59秒、3分、3分01秒", "2分59秒不熄灭，达到3分钟后熄灭，3分01秒保持熄灭", "Exception & Boundary", "P0-High"),
        ("自动点亮", "显示屏熄灭状态下开门点亮", "正常功能", "显示屏处于熄灭状态", "打开冰箱门", "显示屏点亮", "Functionality", "P1-Medium"),
        ("自动点亮", "显示屏熄灭状态下按任一按键点亮", "正常功能", "显示屏处于熄灭状态", "按下任一按键", "显示屏点亮", "Functionality", "P1-Medium"),
        ("状态保持", "点亮状态下按键不重复点亮", "状态保持", "显示屏已经处于点亮状态", "按下任一按键或打开冰箱门", "显示屏保持点亮，不重复触发点亮动作，不出现异常闪烁", "Stability", "P1-Medium"),
        ("异常/边界", "门未关闭时即使无按键操作也不应自动熄灭", "异常/无效操作", "冰箱门处于打开状态，显示屏点亮", "等待超过3分钟且无按键操作", "显示屏不因“门关闭无按键3分钟”规则触发熄灭", "Exception & Boundary", "P0-High"),
    ]
    points: list[GeneratedTestPoint] = []
    for index, (section, title, dimension, pre, action, expected, case_type, priority) in enumerate(rows, start=1):
        points.append(
            GeneratedTestPoint(
                id=f"TP-{index:03d}",
                module="显示屏控制",
                section=section,
                folder=f"显示屏控制 > {section}",
                title=title,
                dimension=dimension,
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


def _points_to_tree(points: list[GeneratedTestPoint]) -> TreeNode:
    # 思维导图只从接口返回的 testPoints 聚合，根节点仅是展示容器，不参与 Module 字段。
    modules: dict[str, dict[str, list[GeneratedTestPoint]]] = defaultdict(lambda: defaultdict(list))
    for point in points:
        modules[point.module][point.section].append(point)
    return TreeNode(
        name="冰箱软件测试点",
        children=[
            TreeNode(
                name=module,
                children=[
                    TreeNode(name=section, children=[TreeNode(name=point.title) for point in section_points])
                    for section, section_points in sections.items()
                ],
            )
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
        "qualityWarnings": warnings,
    }


def _preconditions(point: GeneratedTestPoint) -> list[str]:
    if point.briefPrecondition:
        return [point.briefPrecondition]
    if re.search(r"OTA|升级", point.title):
        return ["设备已上电并联网", "当前版本满足升级前置条件"]
    if re.search(r"显示板|组合键|锁定|解锁|调温", point.title + point.folder):
        return ["冰箱已上电", "显示板工作正常"]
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
        return ["确认测试前置条件已满足", point.briefAction, "观察功能状态"]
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
    return ["进入对应功能页面", f"执行{title}", "观察 App、设备或显示板状态"]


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
    if re.search(r"断网|断电|异常|失败|无效", title):
        return "Exception & Boundary"
    if re.search(r"OTA|升级后", title):
        return "Regression"
    if re.search(r"同步|联动", title):
        return "Integration"
    if re.search(r"UI|文案|图标|标题|按钮|解锁|按键", title):
        return "Usability"
    if re.search(r"恢复", title):
        return "Recovery"
    return "Functionality"


def _priority(title: str) -> str:
    if re.search(r"开启|关闭|默认|主流程|断网|断电|OTA|无效|失败", title):
        return "P0-High"
    if re.search(r"UI|文案|图标", title):
        return "P2-Low"
    return "P1-Medium"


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
