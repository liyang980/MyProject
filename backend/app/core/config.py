"""从环境变量与 backend/.env 加载全局配置（AI 提供商、目录、CORS、Excel 默认值等）。"""

from functools import cached_property
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    app_env: str = "local"
    data_dir_raw: str = "data"
    ai_provider: str = "mock"
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-v4-flash"
    deepseek_thinking: str = "disabled"
    ai_timeout_seconds: int = 90
    max_input_tokens: int = 12800
    llm_provider: str = "mock"
    llm_api_base: str = "https://api.openai.com/v1"
    llm_api_key: str = ""
    llm_model: str = "gpt-4o-mini"
    model_context_window: int = 16000
    token_block_threshold_ratio: float = 0.8
    long_doc_mode: str = "chunk"
    feishu_app_id: str = ""
    feishu_app_secret: str = ""
    cors_origins_raw: str = "http://localhost:5173,http://127.0.0.1:5173"
    excel_default_type: str = "Functionality"
    excel_default_priority: str = "P0 - High"
    excel_default_preconditions: str = "冰箱已上电并绑定 APP"
    excel_execution_estimate_hour: str = "2.0m"
    excel_man_hour_estimate: str = "3.0m"

    @cached_property
    def data_dir(self) -> Path:
        return Path(self.data_dir_raw)

    @cached_property
    def exports_dir(self) -> Path:
        return self.data_dir / "exports"

    @property
    def cors_origins(self) -> list[str]:
        return [item.strip() for item in self.cors_origins_raw.split(",") if item.strip()]

    @property
    def generation_token_limit(self) -> int:
        return min(self.max_input_tokens, int(self.model_context_window * self.token_block_threshold_ratio))

    @property
    def active_ai_provider(self) -> str:
        return (self.ai_provider or self.llm_provider or "mock").strip().lower()


settings = Settings()
