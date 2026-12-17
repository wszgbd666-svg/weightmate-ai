"""Runtime configuration loaded from environment variables / agent/.env."""
from __future__ import annotations

import os
from pathlib import Path

AGENT_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader so the service has no extra dependency."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


_load_dotenv(AGENT_DIR / ".env")


class Settings:
    # --- 大模型（OpenAI 兼容接口，默认 DeepSeek）---
    llm_base_url: str = os.getenv("LLM_BASE_URL", "https://api.deepseek.com").rstrip("/")
    llm_api_key: str = os.getenv("LLM_API_KEY", "")
    llm_model: str = os.getenv("LLM_MODEL", "deepseek-chat")
    llm_timeout_seconds: float = float(os.getenv("LLM_TIMEOUT_SECONDS", "120"))

    # --- 视觉模型（默认火山方舟 Ark，多模态）---
    vision_base_url: str = os.getenv(
        "VISION_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3"
    ).rstrip("/")
    vision_api_key: str = os.getenv("VISION_API_KEY", "")
    vision_model: str = os.getenv("VISION_MODEL", "")
    vision_timeout_seconds: float = float(os.getenv("VISION_TIMEOUT_SECONDS", "120"))

    # --- 数据库 & 鉴权 ---
    database_url: str = os.getenv(
        "DATABASE_URL", f"sqlite:///{(AGENT_DIR / 'agent.db').as_posix()}"
    )
    app_secret: str = os.getenv("APP_SECRET", "change-me-in-production")
    token_ttl_seconds: int = int(os.getenv("TOKEN_TTL_SECONDS", str(7 * 24 * 3600)))
    # 演示账号 demo 始终免密；其他用户名需要 USER_PASSWORDS 中的口令。
    # ALLOW_FREE_SIGNUP=1 恢复旧行为（任意用户名免密签发），只用于本地开发与测试。
    allow_free_signup: bool = os.getenv("ALLOW_FREE_SIGNUP", "0").strip() == "1"
    user_passwords: str = os.getenv("USER_PASSWORDS", "")  # JSON {"alice":"pwd"} 或 alice=pwd,bob=pwd

    # --- 定时任务 ---
    nightly_hour: int = int(os.getenv("NIGHTLY_HOUR", "21"))
    nightly_minute: int = int(os.getenv("NIGHTLY_MINUTE", "0"))

    # --- 其他 ---
    cors_origins: str = os.getenv("CORS_ORIGINS", "*")
    # 部署在子路径（如 /agent）时设置，Swagger 文档才能拿到正确的 openapi.json 地址
    root_path: str = os.getenv("ROOT_PATH", "")
    max_upload_mb: int = int(os.getenv("MAX_UPLOAD_MB", "20"))
    searxng_url: str = os.getenv("SEARXNG_URL", "").rstrip("/")

    # --- 可选：把智能体写入的记录镜像到 App 的 Supabase 表（默认关闭）---
    supabase_url: str = os.getenv("SUPABASE_URL", "").rstrip("/")
    supabase_service_role_key: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    # 智能体用户名 -> Supabase auth.users.id，JSON 或 demo=uuid,demo2=uuid2
    supabase_user_map: str = os.getenv("SUPABASE_USER_MAP", "")


settings = Settings()
