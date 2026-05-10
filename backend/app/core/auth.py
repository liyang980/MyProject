"""Simple shared-password authentication for the internal web deployment."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Any

from app.core.config import settings


class AuthError(Exception):
    """Raised when a token cannot be trusted."""


def auth_status() -> dict[str, bool]:
    # enabled 表示当前环境要求登录；configured 表示口令和签名密钥足够发 token。
    return {
        "enabled": settings.auth_enabled,
        "configured": _password_configured() and bool(_token_secret()),
    }


def verify_password(password: str) -> bool:
    # 支持明文口令便于本地测试，生产环境推荐只配置 sha256。
    if not _password_configured():
        return False
    candidate = password or ""
    if settings.access_password:
        return secrets.compare_digest(candidate, settings.access_password)
    digest = hashlib.sha256(candidate.encode("utf-8")).hexdigest()
    return secrets.compare_digest(digest, settings.access_password_sha256.lower())


def create_token() -> str:
    # 轻量 HMAC token，避免引入数据库或服务端会话存储。
    now = int(time.time())
    payload = {
        "iat": now,
        "exp": now + max(60, settings.auth_token_ttl_seconds),
        "nonce": secrets.token_urlsafe(12),
    }
    body = _b64(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signature = _sign(body)
    return f"{body}.{signature}"


def verify_token(token: str) -> dict[str, Any]:
    # 校验签名和过期时间；payload 只承载时效信息，不存业务数据。
    try:
        body, signature = token.split(".", 1)
    except ValueError as exc:
        raise AuthError("invalid token") from exc
    if not hmac.compare_digest(_sign(body), signature):
        raise AuthError("invalid token signature")
    try:
        payload = json.loads(_unb64(body))
    except Exception as exc:
        raise AuthError("invalid token payload") from exc
    if int(payload.get("exp") or 0) < int(time.time()):
        raise AuthError("token expired")
    return payload


def _password_configured() -> bool:
    return bool(settings.access_password or settings.access_password_sha256)


def _token_secret() -> str:
    return settings.auth_token_secret or settings.access_password_sha256 or settings.access_password


def _sign(body: str) -> str:
    secret = _token_secret()
    if not secret:
        raise AuthError("auth token secret is not configured")
    digest = hmac.new(secret.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).digest()
    return _b64(digest)


def _b64(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def _unb64(value: str) -> str:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(f"{value}{padding}").decode("utf-8")
