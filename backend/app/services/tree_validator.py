"""测试树校验与规范化：从 LLM 原始文本抽取 JSON、校验四级结构、扁平化与 Markdown。"""

import json
import re
from uuid import uuid4
from typing import Any

from app.schemas.models import TreeNode


class TreeValidationError(ValueError):
    pass


def parse_tree_from_output(raw: str) -> TreeNode:
    # 入口函数：先抽取 JSON，再规范化为四级 TreeNode。
    data = extract_json_object(raw)
    return normalize_tree(data)


def extract_json_object(raw: str) -> dict[str, Any]:
    """从纯 JSON、markdown 代码块或文中首个平衡 `{...}` 中解析出对象。"""
    text = raw.strip()
    if not text:
        raise TreeValidationError("AI 返回为空")

    try:
        data = json.loads(text)
        if isinstance(data, dict):
            return data
    except json.JSONDecodeError:
        pass

    block_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.I | re.S)
    if block_match:
        try:
            data = json.loads(block_match.group(1))
            if isinstance(data, dict):
                return data
        except json.JSONDecodeError:
            pass

    extracted = _first_balanced_json(text)
    if extracted:
        try:
            data = json.loads(extracted)
            if isinstance(data, dict):
                return data
        except json.JSONDecodeError as exc:
            raise TreeValidationError(f"AI 返回 JSON 解析失败：{exc}") from exc

    raise TreeValidationError("AI 返回格式异常，已保留原始输出")


def normalize_tree(data: dict[str, Any]) -> TreeNode:
    # 统一根节点名称，避免模型输出不同项目名影响前端展示和导出。
    normalized = _normalize_node(data, level=0)
    normalized["name"] = "冰箱功能测试点"
    tree = TreeNode.model_validate(normalized)
    validate_four_level_tree(tree)
    return tree


def validate_four_level_tree(tree: TreeNode) -> TreeNode:
    # Excel 导出要求根节点下刚好四级业务结构，叶子节点承载“测试场景：预期”。
    if not tree.name.strip():
        raise TreeValidationError("根节点名称不能为空")
    if not tree.children:
        raise TreeValidationError("根节点必须包含 children")
    for child in tree.children:
        _validate_node(child, level=1, path=[tree.name])
    return tree


def flatten_tree(tree: TreeNode) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []

    def split_leaf(name: str) -> tuple[str, str]:
        if "：" in name:
            left, right = name.rsplit("：", 1)
            return left.strip(), right.strip()
        if ":" in name:
            left, right = name.rsplit(":", 1)
            return left.strip(), right.strip()
        return name.strip(), ""

    def walk(node: TreeNode, path: list[str]) -> None:
        if node.children:
            for child in node.children:
                walk(child, path + [node.name])
            return
        module, sub_feature, category = (path + ["", "", ""])[1:4]
        scenario, expected = split_leaf(node.name)
        rows.append(
            {
                "Module": module,
                "Section": sub_feature,
                "Folder": category,
                "Scenario": scenario,
                "Expected Result": expected,
            }
        )

    walk(tree, [])
    return rows


def tree_to_markdown(tree: TreeNode) -> str:
    # 前端复制 Markdown 与后端导出 Markdown 共用该缩进格式。
    lines: list[str] = []

    def walk(node: TreeNode, depth: int) -> None:
        prefix = "  " * depth + "- "
        lines.append(f"{prefix}{node.name}")
        for child in node.children or []:
            walk(child, depth + 1)

    walk(tree, 0)
    return "\n".join(lines)


def _normalize_node(raw: Any, level: int) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise TreeValidationError(f"第 {level} 层节点必须是对象")

    name = str(raw.get("name") or "").strip()
    if not name:
        raise TreeValidationError(f"第 {level} 层节点缺少 name")

    node: dict[str, Any] = {"id": str(raw.get("id") or uuid4()), "name": name}
    children = raw.get("children")
    if level < 4:
        if not isinstance(children, list) or not children:
            raise TreeValidationError(f"第 {level} 层节点必须包含 children：{name}")
        node["children"] = [_normalize_node(child, level + 1) for child in children]
    elif isinstance(children, list) and children:
        raise TreeValidationError(f"第 4 层叶子节点不能包含 children：{name}")

    return node


def _validate_node(node: TreeNode, level: int, path: list[str]) -> None:
    if not node.name.strip():
        raise TreeValidationError("节点名称不能为空：" + " > ".join(path))
    if level < 4:
        if not node.children:
            raise TreeValidationError(f"第 {level} 层节点必须包含 children: {node.name}")
        for child in node.children:
            _validate_node(child, level + 1, path + [node.name])
        return

    if node.children:
        raise TreeValidationError(f"第 4 层叶子节点不得包含 children: {node.name}")


def _first_balanced_json(text: str) -> str | None:
    """在字符串中查找第一个花括号配平的 JSON 片段（忽略字符串内的括号）。"""
    start = text.find("{")
    if start < 0:
        return None

    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue

        if char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[start : index + 1]
    return None
