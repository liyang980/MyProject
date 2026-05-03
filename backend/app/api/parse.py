"""文档解析接口：粘贴文本、上传 DOCX/PDF/TXT，以及飞书链接（需配置凭证，当前为预留）。"""

from fastapi import APIRouter, File, HTTPException, UploadFile

from app.parsers.docx_parser import parse_docx
from app.parsers.feishu_parser import parse_feishu_url
from app.parsers.pdf_parser import parse_pdf
from app.parsers.text_parser import parse_bytes, parse_text
from app.schemas.models import DocumentParseResult, FeishuParseRequest, TextParseRequest

router = APIRouter()


@router.post("/parse/text", response_model=DocumentParseResult)
def parse_pasted_text(payload: TextParseRequest) -> DocumentParseResult:
    return parse_text(payload.text, source_type="pasted_text")


@router.post("/parse/file", response_model=DocumentParseResult)
async def parse_file(file: UploadFile = File(...)) -> DocumentParseResult:
    content = await file.read()
    suffix = (file.filename or "").lower().rsplit(".", 1)[-1]
    try:
        if suffix == "docx":
            return parse_docx(content)
        if suffix == "pdf":
            return parse_pdf(content)
        if suffix in {"txt", "md"}:
            return parse_text(parse_bytes(content), source_type="txt")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"解析失败：{exc}") from exc
    raise HTTPException(status_code=400, detail="仅支持 DOCX/PDF/TXT/MD 文件")


@router.post("/parse/feishu", response_model=DocumentParseResult)
def parse_feishu(payload: FeishuParseRequest) -> DocumentParseResult:
    try:
        return parse_feishu_url(payload.url)
    except Exception as exc:
        raise HTTPException(status_code=501, detail=str(exc)) from exc
