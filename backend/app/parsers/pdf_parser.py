"""使用 PyMuPDF 按页提取 PDF 文本；扫描件无文本时会给出警告（未接 OCR）。"""

import fitz

from app.parsers.text_parser import clean_text
from app.schemas.models import DocumentParseResult, DocumentSection
from app.services.token_estimator import estimate_tokens


def parse_pdf(content: bytes) -> DocumentParseResult:
    doc = fitz.open(stream=content, filetype="pdf")
    pages: list[str] = []
    warnings: list[str] = []
    for page_no, page in enumerate(doc, start=1):
        text = page.get_text("text").strip()
        if text:
            pages.append(f"[第 {page_no} 页]\n{text}")
    if not pages:
        warnings.append("未提取到 PDF 文本；扫描件 PDF 一期暂不支持 OCR，请转为可复制文本。")
    text = clean_text("\n\n".join(pages))
    return DocumentParseResult(
        source_type="pdf",
        text=text,
        estimated_tokens=estimate_tokens(text),
        sections=[DocumentSection(title="PDF 文本", level=1, content=text[:4000])] if text else [],
        warnings=warnings,
    )
