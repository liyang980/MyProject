"""FastAPI 应用入口：挂载路由、CORS、健康检查与导出文件静态目录。"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import export, generate, parse, test_generation
from app.core.config import settings

app = FastAPI(title="Fridge Testpoint Generator", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(parse.router, prefix="/api", tags=["parse"])
app.include_router(generate.router, prefix="/api", tags=["generate"])
app.include_router(test_generation.router, prefix="/api", tags=["test-generation"])
app.include_router(export.router, prefix="/api", tags=["export"])

settings.data_dir.mkdir(parents=True, exist_ok=True)
settings.exports_dir.mkdir(parents=True, exist_ok=True)
app.mount("/exports", StaticFiles(directory=str(settings.exports_dir)), name="exports")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
