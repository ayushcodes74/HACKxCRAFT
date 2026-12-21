"""Environment-driven configuration for Arogya Facility Discovery API."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)
except ImportError:  # pragma: no cover
    logging.getLogger("arogya").debug(
        "python-dotenv not installed; relying on process environment."
    )


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(raw: str | None) -> list[str]:
    if not raw or not raw.strip():
        return []
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


@dataclass(frozen=True)
class Settings:
    """Application settings loaded from environment variables."""

    app_name: str = field(
        default_factory=lambda: os.getenv("APP_NAME", "Arogya Facility Discovery API")
    )
    app_env: str = field(default_factory=lambda: os.getenv("APP_ENV", "development"))
    app_version: str = field(default_factory=lambda: os.getenv("APP_VERSION", "0.1.0"))
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            _parse_origins(
                os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
            )
        )
    )
    cors_allow_credentials: bool = field(
        default_factory=lambda: _parse_bool(
            os.getenv("CORS_ALLOW_CREDENTIALS"), default=False
        )
    )
    default_page_limit: int = field(
        default_factory=lambda: int(os.getenv("DEFAULT_PAGE_LIMIT", "20"))
    )
    max_page_limit: int = field(
        default_factory=lambda: int(os.getenv("MAX_PAGE_LIMIT", "100"))
    )
    repository_backend: str = field(
        default_factory=lambda: os.getenv("REPOSITORY_BACKEND", "demo").strip().lower()
    )
    max_upload_bytes: int = field(
        default_factory=lambda: int(os.getenv("MAX_UPLOAD_BYTES", str(5 * 1024 * 1024)))
    )
    ocr_backend: str = field(
        default_factory=lambda: os.getenv("OCR_BACKEND", "rapidocr").strip().lower()
    )
    google_client_id: str | None = field(
        default_factory=lambda: (os.getenv("GOOGLE_CLIENT_ID") or "").strip() or None
    )
    firebase_project_id: str | None = field(
        default_factory=lambda: (os.getenv("FIREBASE_PROJECT_ID") or "").strip() or None
    )
    admin_google_subs: tuple[str, ...] = field(
        default_factory=lambda: tuple(_parse_origins(os.getenv("ADMIN_GOOGLE_SUBS")))
    )
    admin_firebase_uids: tuple[str, ...] = field(
        default_factory=lambda: tuple(_parse_origins(os.getenv("ADMIN_FIREBASE_UIDS")))
    )
    admin_emails: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            email.lower() for email in _parse_origins(os.getenv("ADMIN_EMAILS"))
        )
    )
    admin_login_id: str | None = field(
        default_factory=lambda: (os.getenv("ADMIN_LOGIN_ID") or "").strip() or None
    )
    admin_password_hash: str | None = field(
        default_factory=lambda: (os.getenv("ADMIN_PASSWORD_HASH") or "").strip() or None
    )
    admin_password: str | None = field(
        default_factory=lambda: (os.getenv("ADMIN_PASSWORD") or "").strip() or None
    )
    admin_session_secret: str | None = field(
        default_factory=lambda: (os.getenv("ADMIN_SESSION_SECRET") or "").strip() or None
    )
    # AI/ML providers (Groq -> OpenRouter text; Gemini -> OpenRouter opt-in vision)
    groq_api_key: str | None = field(
        default_factory=lambda: (os.getenv("GROQ_API_KEY") or "").strip() or None
    )
    groq_model: str = field(
        default_factory=lambda: os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    )
    openrouter_api_key: str | None = field(
        default_factory=lambda: (os.getenv("OPENROUTER_API_KEY") or "").strip() or None
    )
    openrouter_model: str = field(
        default_factory=lambda: os.getenv(
            "OPENROUTER_MODEL", "google/gemma-4-31b-it:free"
        ).strip()
    )
    openrouter_vision_model: str = field(
        default_factory=lambda: os.getenv(
            "OPENROUTER_VISION_MODEL", "google/gemini-2.0-flash-001"
        ).strip()
    )
    gemini_api_key: str | None = field(
        default_factory=lambda: (os.getenv("GEMINI_API_KEY") or "").strip() or None
    )
    gemini_vision_model: str = field(
        default_factory=lambda: os.getenv("GEMINI_VISION_MODEL", "gemini-2.5-flash").strip()
    )
    llm_provider_order: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            p.lower() for p in _parse_origins(os.getenv("LLM_PROVIDER_ORDER", "groq,openrouter"))
        )
    )
    vision_provider_order: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            p.lower() for p in _parse_origins(os.getenv("VISION_PROVIDER_ORDER", "gemini,openrouter"))
        )
    )
    prewarm_ai: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("PREWARM_AI"), default=False)
    )
    rate_limit_enabled: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("RATE_LIMIT_ENABLED"), default=True)
    )
    rate_limit_ocr_per_minute: int = field(
        default_factory=lambda: int(os.getenv("RATE_LIMIT_OCR_PER_MINUTE", "30"))
    )
    rate_limit_chat_per_minute: int = field(
        default_factory=lambda: int(os.getenv("RATE_LIMIT_CHAT_PER_MINUTE", "60"))
    )
    rate_limit_ai_per_minute: int = field(
        default_factory=lambda: int(os.getenv("RATE_LIMIT_AI_PER_MINUTE", "60"))
    )

    def __post_init__(self) -> None:
        if "*" in self.cors_origins and self.cors_allow_credentials:
            raise ValueError(
                "Invalid CORS configuration: wildcard origin '*' cannot be combined "
                "with CORS_ALLOW_CREDENTIALS=true."
            )
        if self.default_page_limit < 1 or self.max_page_limit < 1:
            raise ValueError("Pagination limits must be positive integers.")
        if self.default_page_limit > self.max_page_limit:
            raise ValueError("DEFAULT_PAGE_LIMIT cannot exceed MAX_PAGE_LIMIT.")
        if self.max_upload_bytes < 1:
            raise ValueError("MAX_UPLOAD_BYTES must be a positive integer.")
        if (
            self.rate_limit_ocr_per_minute < 1
            or self.rate_limit_chat_per_minute < 1
            or self.rate_limit_ai_per_minute < 1
        ):
            raise ValueError("Rate limits must be positive integers.")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
