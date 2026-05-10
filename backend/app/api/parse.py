"""文档解析接口：粘贴文本、上传 DOCX/PDF/TXT，以及飞书链接（需配置凭证，当前为预留）。"""

from fastapi import APIRouter, File, HTTPException, UploadFile

from app.core.config import settings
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
    # 共享部署下先限制文件大小，避免大文件解析拖垮服务进程。
    content = await file.read()
    if len(content) > settings.max_upload_bytes:
        max_mb = settings.max_upload_bytes // (1024 * 1024)
        raise HTTPException(status_code=413, detail=f"文件过大，请上传不超过 {max_mb}MB 的文件")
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
    # 预留入口：当前前端未开放，后续接入飞书 OpenAPI 后可复用该路由。
    try:
        return parse_feishu_url(payload.url)
    except Exception as exc:
        raise HTTPException(status_code=501, detail=str(exc)) from exc
