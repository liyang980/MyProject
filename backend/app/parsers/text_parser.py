"""纯文本清洗、二进制编码探测与粘贴文本解析结果封装。"""

from charset_normalizer import from_bytes

from app.schemas.models import DocumentParseResult, DocumentSection
from app.services.token_estimator import estimate_tokens


def clean_text(text: str) -> str:
    lines = [line.strip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    cleaned: list[str] = []
    blank_seen = False
    for line in lines:
        if not line:
            if not blank_seen:
                cleaned.append("")
            blank_seen = True
            continue
        blank_seen = False
        cleaned.append(line)
    return "\n".join(cleaned).strip()


def parse_bytes(content: bytes) -> str:
    result = from_bytes(content).best()
    if result is None:
        return content.decode("utf-8", errors="ignore")
    return str(result)


def parse_text(text: str, source_type: str = "pasted_text") -> DocumentParseResult:
    cleaned = clean_text(text)
    title = cleaned.splitlines()[0][:80] if cleaned else "粘贴文本"
    return DocumentParseResult(
        source_type=source_type,
        text=cleaned,
        estimated_tokens=estimate_tokens(cleaned),
        sections=[DocumentSection(title=title, level=1, content=cleaned[:4000])] if cleaned else [],
        warnings=[] if cleaned else ["输入文本为空"],
    )
