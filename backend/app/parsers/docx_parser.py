"""使用 python-docx 解析 Word：提取标题层级、正文与表格，并合并为纯文本。"""

from io import BytesIO

from docx import Document

from app.parsers.text_parser import clean_text
from app.schemas.models import DocumentParseResult, DocumentSection, TableBlock
from app.services.token_estimator import estimate_tokens


def parse_docx(content: bytes) -> DocumentParseResult:
    doc = Document(BytesIO(content))
    parts: list[str] = []
    sections: list[DocumentSection] = []
    current = DocumentSection(title="文档正文", level=1, content="")

    for paragraph in doc.paragraphs:
        text = paragraph.text.strip()
        if not text:
            continue
        style = paragraph.style.name if paragraph.style else ""
        if style.startswith("Heading"):
            if current.content or current.tables:
                sections.append(current)
            level_text = "".join(ch for ch in style if ch.isdigit())
            current = DocumentSection(title=text, level=int(level_text or 1), content="")
        else:
            current.content += text + "\n"
        parts.append(text)

    for table in doc.tables:
        rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
        if not rows:
            continue
        block = TableBlock(headers=rows[0], rows=rows[1:])
        current.tables.append(block)
        parts.append("| " + " | ".join(rows[0]) + " |")
        for row in rows[1:]:
            parts.append("| " + " | ".join(row) + " |")

    if current.content or current.tables or not sections:
        sections.append(current)

    text = clean_text("\n".join(parts))
    return DocumentParseResult(
        source_type="docx",
        text=text,
        estimated_tokens=estimate_tokens(text),
        sections=sections,
        warnings=[],
    )
