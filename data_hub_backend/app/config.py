"""
李大霄投资战略（第三版）智能市场数据中枢 · 服务端配置模块 (app/config.py)
所有密钥仅从服务器环境变量 / .env 读取，绝不暴露完整密钥给前端。
"""
from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BACKEND_ROOT / "db" / "market_hub.db"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    hub_host: str = "127.0.0.1"
    hub_port: int = 8090
    allowed_origins: str = "http://127.0.0.1:8080,http://localhost:8080,http://127.0.0.1:8081,http://localhost:8081,http://127.0.0.1:8082,http://localhost:8082,http://127.0.0.1:8090,https://chengpingan101-boop.github.io,null"

    # 本地默认 SQLite，迁移 PostgreSQL 时只需通过 DATABASE_URL 切换
    database_url: str = f"sqlite:///{DEFAULT_DB_PATH.as_posix()}"

    rate_limit_per_minute: int = 180
    http_timeout_seconds: float = 8.0
    min_collect_cooldown_seconds: int = 15
    discovery_max_concurrent: int = 2
    # 硬性安全锁：永远禁止未经人工审核自动执行生成代码
    rae_auto_execute_generated: bool = False

    scheduler_enabled: bool = True
    scheduler_interval_seconds: int = 300

    # 可选服务端 AI 增强配置（仅后端持有，前端仅见脱敏状态）
    ai_api_base_url: str = "https://api.deepseek.com/v1"
    ai_api_model: str = "deepseek-chat"
    ai_api_key: str = ""

    # 公网公开访问安全设置：公网访客默认只读浏览，管理写操作需本机访问或携带 X-Admin-Token
    public_readonly_protect: bool = True
    admin_api_token: str = ""

    def masked_ai_key(self) -> str:
        key = (self.ai_api_key or "").strip()
        if not key:
            return "未配置（使用内置事实结构化引擎）"
        if len(key) <= 8:
            return "****"
        return f"{key[:4]}****{key[-4:]}"

    def db_dialect(self) -> str:
        url = (self.database_url or "").lower()
        if url.startswith("postgresql"):
            return "postgresql"
        return "sqlite"


settings = Settings()
