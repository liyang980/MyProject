"""将四级测试树转为 Excel 用例行：推断优先级、前置条件、步骤与工时，并写入 xlsx。"""

from dataclasses import dataclass
from datetime import datetime
from io import BytesIO
import re

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.schemas.models import TreeNode

HEADERS = [
    "Module",
    "Section",
    "Folder",
    "Title",
    "Type",
    "Priority",
    "Preconditions",
    "Steps",
    "Expected Result",
    "Execution Estimate",
    "Man-hour Estimate",
    "Status",
    "Quality Warnings",
]

WIDTHS = [12, 14, 30, 36, 16, 14, 38, 42, 50, 18, 18, 14, 34]
TRIGGER_WORDS = [
    "点击",
    "开启",
    "关闭",
    "设置",
    "切换",
    "修改",
    "断开",
    "恢复",
    "断电",
    "上电",
    "等待",
    "拔插",
    "触发",
    "进入测试模式",
    "下发指令",
]


@dataclass
class TestCase:
    """后端导出用例行对象，字段顺序与 HEADERS 一一对应。"""

    module: str
    section: str
    folder: str
    title: str
    case_type: str
    priority: str
    preconditions: str
    steps: str
    expected_result: str
    execution_estimate: str
    man_hour_estimate: str
    status: str = "已生成"
    quality_warnings: str = ""

    def as_row(self) -> list[str]:
        return [
            self.module,
            self.section,
            self.folder,
            self.title,
            self.case_type,
            self.priority,
            self.preconditions,
            self.steps,
            self.expected_result,
            self.execution_estimate,
            self.man_hour_estimate,
            self.status,
            self.quality_warnings,
        ]

    def as_dict(self) -> dict[str, str]:
        return dict(zip(HEADERS, self.as_row()))


def flatten_tree_to_cases(tree_data: TreeNode) -> list[dict[str, str]]:
    # 四级树叶子节点转用例行：路径提供模块/分组，叶子名称提供标题和预期。
    cases: list[dict[str, str]] = []

    def walk(node: TreeNode, path: list[str]) -> None:
        if node.children:
            for child in node.children:
                walk(child, path + [node.name])
            return

        module = path[1].strip() if len(path) > 1 and path[1].strip() else "未分类"
        sub_function = path[2].strip() if len(path) > 2 and path[2].strip() else ""
        category = path[3].strip() if len(path) > 3 and path[3].strip() else "未分类"
        title, expected = split_title_expected(node.name)
        raw_case = {
            "module_path": module,
            "sub_function": sub_function,
            "category": category,
            "title": title,
            "expected_result": expected,
            "path_text": " ".join(path + [node.name]),
        }
        steps = infer_steps(raw_case)
        priority = infer_priority(raw_case)
        execution_estimate, man_hour_estimate = infer_estimate(raw_case)
        case = TestCase(
            module="插件",
            section="冰箱服务",
            folder=build_folder_path(module, category),
            title=title,
            case_type="Functionality",
            priority=priority,
            preconditions=infer_preconditions(raw_case),
            steps=steps,
            expected_result=infer_expected_result(raw_case, steps),
            execution_estimate=execution_estimate,
            man_hour_estimate=man_hour_estimate,
            status="已生成",
            quality_warnings="",
        )
        cases.append(case.as_dict())

    walk(tree_data, [])
    return cases


def split_title_expected(leaf_name: str) -> tuple[str, str]:
    english_index = leaf_name.rfind(":")
    chinese_index = leaf_name.rfind("：")
    if english_index >= 0:
        return leaf_name[:english_index].strip(), leaf_name[english_index + 1 :].strip()
    if chinese_index >= 0:
        return leaf_name[:chinese_index].strip(), leaf_name[chinese_index + 1 :].strip()
    return leaf_name.strip(), ""


def build_folder_path(module: str, category: str) -> str:
    module_value = module.strip() or "未分类"
    category_value = category.strip() or "未分类"
    return f"冰箱服务>{module_value}>{category_value}"


def infer_priority(case: dict[str, str]) -> str:
    text = _case_text(case)
    if "强力制冷" in text and re.search(r"强力(轻音|静音)", text):
        return "P1-Medium"
    if re.search(r"故障|报警|异常|断电|断网|边界|互斥|保护|通信异常", text, re.I):
        return "P0-High"
    if re.search(r"APP|联动|HMI|交互|状态同步|功能实现|时序逻辑|同步|推送", text, re.I):
        return "P1-Medium"
    if re.search(r"页面返回|文案显示|普通\s*UI|UI 展示|低风险|展示", text, re.I):
        return "P2-Low"
    return "P1-Medium"


def infer_preconditions(case: dict[str, str]) -> str:
    text = _case_text(case)
    title = case.get("title", "")

    if "强力制冷" in text and re.search(r"强力(轻音|静音)", text):
        return "1. 强力制冷已开启\n2. 强力轻音关闭"
    if re.search(r"断网", text, re.I):
        return "1. 冰箱已绑定 APP\n2. 当前网络连接正常"
    if re.search(r"断电", text, re.I):
        return "1. 冰箱当前处于正常运行状态\n2. 支持断电重启测试"
    if re.search(r"APP|插件|远程|推送|状态同步", text, re.I):
        return "1. 冰箱已上电并连接网络\n2. APP 已绑定设备"
    if re.search(r"HMI|显示板|蜂鸣器|图标|按键", text, re.I):
        return "1. 冰箱已上电\n2. 显控板工作正常"
    if "压缩机" in text:
        return "1. 冰箱已上电\n2. 压缩机控制功能正常"
    if "风机" in text:
        return "1. 冰箱已上电\n2. 风机控制功能正常"
    if re.search(r"互斥|联动", title):
        return "1. 冰箱已上电\n2. 相关功能处于可操作状态"
    return "1. 冰箱已上电\n2. 设备处于正常运行状态"


def infer_steps(case: dict[str, str]) -> str:
    # 按关键词生成可执行步骤，避免导出只有测试点标题而不可落地。
    title = case.get("title", "")
    text = _case_text(case)

    if re.search(r"断网.*恢复|恢复.*断网", title):
        steps = [
            "确认冰箱已连接网络且 APP 状态同步正常",
            "断开设备网络",
            "恢复设备网络",
            "打开 APP 插件查看状态",
        ]
        return _numbered(steps)

    if re.search(r"断电.*恢复|恢复.*断电", title):
        steps = [
            "确认功能已处于目标状态",
            "切断冰箱电源",
            "重新上电",
            "查看 APP、HMI 和整机状态",
        ]
        return _numbered(steps)

    if "打开插件首页" in title:
        return _numbered(["打开米家 APP", "进入冰箱设备插件首页"])

    if "强力制冷" in text and re.search(r"强力(轻音|静音)", text):
        return _numbered(["进入运行噪音调节页", "点击强力轻音开关开启"])

    steps: list[str] = []
    if re.search(r"APP|插件|远程|推送|状态同步", text, re.I):
        steps.extend(["进入米家 APP 冰箱插件", "进入对应功能页面"])
    elif re.search(r"HMI|显示板|蜂鸣器|图标|按键", text, re.I):
        steps.append("确认冰箱显控板处于可操作状态")
    else:
        steps.append("根据测试场景完成前置设置")

    if "断网" in title:
        steps.extend(["断开设备网络", "恢复设备网络"])
    if "断电" in title:
        steps.extend(["切断冰箱电源", "重新上电"])

    wait_text = _extract_wait_text(title)
    if wait_text:
        steps.append(f"等待 {wait_text}")

    action = _extract_action(title)
    if action:
        steps.append(action)
    elif not any(keyword in title for keyword in ["断网", "断电"]):
        steps.append("执行测试场景描述中的操作")

    if "边界值" in title or "边界" in text:
        steps.append("分别验证阈值前、阈值点和阈值后的表现")

    if re.search(r"APP|插件|远程|推送|状态同步", text, re.I):
        steps.append("观察 APP 和整机运行状态")
    elif re.search(r"HMI|显示板|蜂鸣器|图标|按键", text, re.I):
        steps.append("观察整机、HMI 显示和蜂鸣器反馈")
    else:
        steps.append("观察实际结果")

    return _numbered(_dedupe_keep_order(steps))


def infer_expected_result(case: dict[str, str], steps: str) -> str:
    # 预期结果尽量与触发步骤编号对应，便于测试人员逐步执行。
    raw_expected = case.get("expected_result", "").strip()
    title = case.get("title", "")
    if not raw_expected:
        return ""

    if re.search(r"断网.*恢复|恢复.*断网", title):
        return "\n".join(
            [
                "2. APP 显示设备离线或控制失败提示",
                "3. 网络恢复后整机保持原运行状态",
                "4. APP 同步显示最新状态",
            ]
        )

    if re.search(r"断电.*恢复|恢复.*断电", title):
        return "\n".join(
            [
                "3. 冰箱重新上电后恢复到断电前保存状态",
                "4. APP、HMI 和整机状态显示一致",
            ]
        )

    parsed_steps = parse_numbered_lines(steps)
    if not parsed_steps:
        return f"1. {raw_expected}"
    if len(parsed_steps) == 1:
        return f"{parsed_steps[0][0]}. {raw_expected}"

    trigger_indexes = find_trigger_step_indexes(parsed_steps)
    if not trigger_indexes:
        trigger_indexes = [parsed_steps[-1][0]]

    segments = _split_expected_segments(raw_expected)
    if len(trigger_indexes) > 1 and len(segments) >= len(trigger_indexes):
        return "\n".join(f"{index}. {segment}" for index, segment in zip(trigger_indexes, segments))

    return f"{trigger_indexes[0]}. {raw_expected}"


def find_trigger_step_indexes(steps: list[tuple[int, str]] | str) -> list[int]:
    parsed = parse_numbered_lines(steps) if isinstance(steps, str) else steps
    return [index for index, content in parsed if any(word in content for word in TRIGGER_WORDS)]


def parse_numbered_lines(value: str) -> list[tuple[int, str]]:
    result: list[tuple[int, str]] = []
    for line in value.splitlines():
        match = re.match(r"\s*(\d+)\.\s*(.+?)\s*$", line)
        if match:
            result.append((int(match.group(1)), match.group(2)))
    return result


def infer_estimate(case: dict[str, str]) -> tuple[str, str]:
    text = _case_text(case)
    long_wait = _extract_wait_minutes(text)
    if long_wait is not None:
        minutes = max(5, long_wait)
        return f"{minutes}m", f"{minutes}m"
    if re.search(r"断网|断电|恢复|边界|等待", text, re.I):
        return "5m", "5m"
    if re.search(r"页面|开关|点击|状态显示|图标|显示", text, re.I):
        return "1m", "1m"
    return "3m", "3m"


def export_cases_to_excel(cases: list[dict[str, str]]) -> bytes:
    # 统一 Excel 样式：冻结表头、自动换行、按内容估算行高。
    wb = Workbook()
    ws = wb.active
    ws.title = "Sheet1"
    ws.append(HEADERS)
    ws.freeze_panes = "A2"

    thin = Side(style="thin", color="D9D9D9")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    header_fill = PatternFill("solid", fgColor="D9EAF7")

    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = header_fill
        cell.border = border
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    for case in cases:
        ws.append([case.get(header, "") for header in HEADERS])

    for row in ws.iter_rows(min_row=2):
        max_lines = 1
        for cell in row:
            cell.border = border
            cell.alignment = Alignment(vertical="top", wrap_text=cell.column in {7, 8, 9, 13})
            value = str(cell.value or "")
            max_lines = max(max_lines, value.count("\n") + 1)
        ws.row_dimensions[row[0].row].height = max(18, min(130, max_lines * 16))

    for idx, width in enumerate(WIDTHS, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = width

    output = BytesIO()
    wb.save(output)
    return output.getvalue()


def build_export_filename() -> str:
    return f"冰箱功能测试用例_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"


def _case_text(case: dict[str, str]) -> str:
    return " ".join(
        [
            case.get("module_path", ""),
            case.get("sub_function", ""),
            case.get("category", ""),
            case.get("title", ""),
            case.get("expected_result", ""),
            case.get("path_text", ""),
        ]
    )


def _extract_action(title: str) -> str:
    switch_match = re.search(r"(点击)?(开启|关闭|切换|设置|修改)(.+?)(开关|模式|温度|档位|功能)?$", title)
    if switch_match:
        verb = switch_match.group(2)
        target = (switch_match.group(3) or "").strip()
        suffix = switch_match.group(4) or ""
        if target:
            if verb in {"开启", "关闭"}:
                return f"点击{target}{suffix}{verb}"
            return f"{verb}{target}{suffix}"

    click_match = re.search(r"(点击|设置|切换|修改|下发指令|进入测试模式)(.+)", title)
    if click_match:
        return f"{click_match.group(1)}{click_match.group(2).strip()}"
    if "打开插件首页" in title:
        return "进入冰箱设备插件首页"
    return ""


def _extract_wait_text(title: str) -> str:
    match = re.search(
        r"超过\s*(\d+)\s*(秒|分钟|min|s)|保持\s*(\d+)\s*(秒|分钟|min|s)|等待\s*(\d+)\s*(秒|分钟|min|s)",
        title,
        re.I,
    )
    if not match:
        return ""
    groups = match.groups()
    for index in (0, 2, 4):
        if groups[index]:
            return f"{groups[index]}{groups[index + 1]}"
    return ""


def _extract_wait_minutes(text: str) -> int | None:
    values: list[int] = []
    for number, unit in re.findall(r"(\d+)\s*(秒|s|分钟|min)", text, flags=re.I):
        value = int(number)
        if unit.lower() in {"秒", "s"}:
            values.append(max(1, round(value / 60)))
        else:
            values.append(value)
    if not values:
        return None
    longest = max(values)
    return longest if longest >= 5 else None


def _split_expected_segments(expected: str) -> list[str]:
    parts = [part.strip() for part in re.split(r"[；;。]\s*|\n+", expected) if part.strip()]
    if len(parts) > 1:
        return parts
    comma_parts = [part.strip() for part in re.split(r"[，,]\s*", expected) if part.strip()]
    return comma_parts if len(comma_parts) > 1 else [expected.strip()]


def _numbered(items: list[str]) -> str:
    return "\n".join(f"{index}. {item}" for index, item in enumerate(items, start=1))


def _dedupe_keep_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        normalized = item.strip()
        if normalized and normalized not in seen:
            seen.add(normalized)
            result.append(normalized)
    return result
