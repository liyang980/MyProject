"""Authentication endpoints for the internal shared deployment."""

from fastapi import APIRouter, HTTPException

from app.core.auth import auth_status, create_token, verify_password
from app.core.config import settings
from app.schemas.models import AuthStatusResponse, LoginRequest, LoginResponse

router = APIRouter()


@router.get("/auth/status", response_model=AuthStatusResponse)
def get_auth_status() -> AuthStatusResponse:
    # 前端登录页通过该接口判断是否需要展示口令输入框。
    return AuthStatusResponse(**auth_status())


@router.post("/auth/login", response_model=LoginResponse)
def login(payload: LoginRequest) -> LoginResponse:
    # 口令校验成功后只返回短期 token，不回传任何敏感配置。
    status = auth_status()
    if not status["enabled"]:
        return LoginResponse(token="", expires_in=0)
    if not status["configured"]:
        raise HTTPException(status_code=503, detail="访问口令未配置，请联系部署维护者")
    if not verify_password(payload.password):
        raise HTTPException(status_code=401, detail="访问口令不正确")
    return LoginResponse(token=create_token(), expires_in=settings.auth_token_ttl_seconds)
