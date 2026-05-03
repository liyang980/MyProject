"""飞书文档 URL 解析（预留）：需配置应用凭证并在本模块接入 OpenAPI 拉取正文。"""

from app.core.config import settings
from app.schemas.models import DocumentParseResult


def parse_feishu_url(url: str) -> DocumentParseResult:
    if not settings.feishu_app_id or not settings.feishu_app_secret:
        raise RuntimeError("飞书适配层已预留，但 FEISHU_APP_ID/FEISHU_APP_SECRET 未配置。")
    raise RuntimeError("飞书 OpenAPI 适配层已预留，请在 app/parsers/feishu_parser.py 中接入企业凭证后的 block 拉取逻辑。")
