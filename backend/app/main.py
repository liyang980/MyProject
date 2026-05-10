"""FastAPI 应用入口：挂载路由、CORS、鉴权、健康检查与生产静态页面。"""

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api import auth, export, generate, parse, test_generation
from app.core.auth import AuthError, auth_status, verify_token
from app.core.config import settings

app = FastAPI(title="Fridge Testpoint Generator", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PUBLIC_PATHS = {
    "/api/health",
    "/api/auth/status",
    "/api/auth/login",
}


@app.middleware("http")
async def require_auth(request: Request, call_next):
    # 鉴权放在统一中间件，业务路由无需逐个声明依赖。
    if not _requires_auth(request.url.path):
        return await call_next(request)
    status = auth_status()
    if not status["configured"]:
        return JSONResponse(status_code=503, content={"detail": "访问口令未配置，请联系部署维护者"})
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token:
        return JSONResponse(status_code=401, content={"detail": "请先输入访问口令"})
    try:
        verify_token(token)
    except AuthError:
        return JSONResponse(status_code=401, content={"detail": "登录已失效，请重新输入访问口令"})
    return await call_next(request)


def _requires_auth(path: str) -> bool:
    # 静态前端页面和登录/健康检查放行；业务 API 与导出文件受保护。
    if not settings.auth_enabled:
        return False
    if path in PUBLIC_PATHS:
        return False
    return path.startswith("/api/") or path.startswith("/exports/")


app.include_router(auth.router, prefix="/api", tags=["auth"])
app.include_router(parse.router, prefix="/api", tags=["parse"])
app.include_router(generate.router, prefix="/api", tags=["generate"])
app.include_router(test_generation.router, prefix="/api", tags=["test-generation"])
app.include_router(export.router, prefix="/api", tags=["export"])

# 导出目录即使在本地首次启动时不存在也会自动创建，避免 StaticFiles 挂载失败。
settings.data_dir.mkdir(parents=True, exist_ok=True)
settings.exports_dir.mkdir(parents=True, exist_ok=True)
app.mount("/exports", StaticFiles(directory=str(settings.exports_dir)), name="exports")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def _mount_frontend() -> None:
    # 只有构建产物存在时才挂载，避免本地开发后端因缺少 dist 启动失败。
    dist_dir = settings.frontend_dist_dir
    index_file = dist_dir / "index.html"
    if index_file.exists():
        app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="frontend")


_mount_frontend()
