"""前后端共用的 Pydantic 模型：文档解析结果、四级测试树、生成/导出请求与响应。"""

from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field

class TableBlock(BaseModel):
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)


class DocumentSection(BaseModel):
    title: str
    level: int = 1
    content: str = ""
    tables: list[TableBlock] = Field(default_factory=list)


class DocumentParseResult(BaseModel):
    task_id: str = Field(default_factory=lambda: str(uuid4()))
    source_type: Literal["docx", "pdf", "txt", "feishu_url", "pasted_text"]
    text: str
    estimated_tokens: int
    sections: list[DocumentSection] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class TextParseRequest(BaseModel):
    text: str


class FeishuParseRequest(BaseModel):
    url: str


class TreeNode(BaseModel):
    """四级测试点树节点：根→模块→子模块→场景→叶子「场景：预期」。"""
    id: str | None = None
    name: str
    source_ref: str | None = None
    children: list["TreeNode"] | None = None


TreeNode.model_rebuild()


class GenerateRequest(BaseModel):
    task_id: str | None = None
    text: str
    document_text: str | None = None
    custom_prompt: str = ""
    source_type: str = "pasted_text"
    provider: Literal["mock", "deepseek"] | None = None


class GenerateResponse(BaseModel):
    tree_data: TreeNode | None = None
    raw_output: str
    valid: bool = False
    success: bool = False
    provider: str = "mock"
    model: str = "mock"
    message: str = ""
    warnings: list[str] = Field(default_factory=list)


class ExportExcelRequest(BaseModel):
    tree_data: TreeNode
    file_name: str = "fridge-testpoints.xlsx"


class ExportExcelResponse(BaseModel):
    file_name: str
    download_url: str
    rows: int


class ExportPreviewResponse(BaseModel):
    cases: list[dict[str, str]]
    total: int
    priority_counts: dict[str, int]
    empty_expected_count: int
