"""测试点树生成接口：将规格文档交给 LLM 适配器，返回符合校验的四级树 JSON。"""

from fastapi import APIRouter

from app.llm.provider_adapter import get_provider
from app.schemas.models import GenerateRequest, GenerateResponse

router = APIRouter()


@router.post("/generate", response_model=GenerateResponse)
async def generate(payload: GenerateRequest) -> GenerateResponse:
    # 旧版导图生成接口仍保留；新版页面主要使用 /test-points/generate 两阶段流程。
    document_text = (payload.document_text or payload.text or "").strip()
    provider = get_provider(payload.provider)
    result = await provider.generate_test_tree(document_text, payload.custom_prompt)

    success = bool(result.get("success"))
    message = str(result.get("message") or ("生成成功" if success else "生成失败"))
    return GenerateResponse(
        success=success,
        valid=success,
        tree_data=result.get("tree_data"),
        raw_output=str(result.get("raw_output") or ""),
        provider=str(result.get("provider") or provider.name),
        model=str(result.get("model") or provider.model),
        message=message,
        warnings=[] if success else [message],
    )
