"""Environment-based application configuration."""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from objectkloud import __version__

# Canonical project root (ObjectKloud/) used to resolve relative storage paths reliably.
PROJECT_ROOT: Path = Path(__file__).resolve().parents[3]

_INSECURE_SECRET_MARKERS: tuple[str, ...] = (
    "dev",
    "test",
    "change",
    "replace",
    "insecure",
    "default",
    "secret",
)


class AppEnvironment(StrEnum):
    """Supported deployment environments."""

    DEVELOPMENT = "development"
    TESTING = "testing"
    STAGING = "staging"
    PRODUCTION = "production"


class LogLevel(StrEnum):
    """Supported application log levels."""

    DEBUG = "DEBUG"
    INFO = "INFO"
    WARNING = "WARNING"
    ERROR = "ERROR"
    CRITICAL = "CRITICAL"


class LogFormat(StrEnum):
    """Supported log output formats."""

    CONSOLE = "console"
    JSON = "json"


class Settings(BaseSettings):
    """Application settings loaded from environment variables and optional .env files.

    Security Note:
        `secret_key` is strictly for server-side session token signing (HMAC-SHA256).
        It must never be used to encrypt or decrypt client files.
    """

    app_name: str = Field(
        default="ObjectKloud",
        description="Public service name reported in API metadata and health probes.",
    )
    app_version: str = Field(
        default=__version__,
        description="Semantic version of the ObjectKloud service.",
    )
    app_env: AppEnvironment = Field(
        default=AppEnvironment.DEVELOPMENT,
        description="Runtime environment identifier.",
    )
    debug: bool = Field(
        default=False,
        description="Enable FastAPI debug mode (disallowed in production).",
    )
    api_v1_prefix: str = Field(
        default="/api/v1",
        description="URL prefix under which version 1 API routes are mounted.",
    )
    log_level: LogLevel = Field(
        default=LogLevel.INFO,
        description="Minimum severity level for centralized logging.",
    )
    log_format: LogFormat = Field(
        default=LogFormat.CONSOLE,
        description="Output format for centralized log records.",
    )
    secret_key: str = Field(
        default="dev-only-insecure-signing-key-minimum-32-chars",
        repr=False,
        description=(
            "Server HMAC-SHA256 signing key for auth tokens (never used for file encryption)."
        ),
    )
    access_token_expire_minutes: int = Field(
        default=60,
        gt=0,
        description="Access token lifetime in minutes.",
    )
    admin_usernames: str = Field(
        default="",
        description=(
            "Comma-separated usernames granted admin privileges (storage stats and compaction)."
        ),
    )
    require_email_verification: bool = Field(
        default=True,
        description="Require email OTP verification before newly registered accounts can sign in.",
    )
    email_verification_expire_minutes: int = Field(
        default=15,
        gt=0,
        description="Lifetime in minutes for 6-digit email verification codes.",
    )
    email_verification_resend_cooldown_seconds: int = Field(
        default=60,
        ge=0,
        description="Minimum seconds between consecutive verification email resends.",
    )
    email_verification_max_attempts: int = Field(
        default=5,
        gt=0,
        description="Maximum incorrect verification code attempts before invalidation.",
    )
    smtp_host: str = Field(
        default="",
        description="SMTP server hostname for outgoing verification emails (empty logs in dev).",
    )
    smtp_port: int = Field(
        default=587,
        gt=0,
        le=65535,
        description="SMTP server port.",
    )
    smtp_username: str = Field(
        default="",
        description="Optional SMTP authentication username.",
    )
    smtp_password: str = Field(
        default="",
        repr=False,
        description="Optional SMTP authentication password.",
    )
    smtp_from_email: str = Field(
        default="noreply@objectkloud.local",
        description="From email address used for outgoing transactional emails.",
    )
    smtp_use_tls: bool = Field(
        default=True,
        description="Use STARTTLS when connecting to the SMTP server.",
    )
    auth_rate_limit_register_max: int = Field(
        default=5,
        gt=0,
        description="Maximum registration attempts per client IP per window.",
    )
    auth_rate_limit_register_window_seconds: int = Field(
        default=3600,
        gt=0,
        description="Sliding window in seconds for registration rate limiting.",
    )
    auth_rate_limit_login_max: int = Field(
        default=10,
        gt=0,
        description="Maximum login attempts per client IP per window.",
    )
    auth_rate_limit_login_window_seconds: int = Field(
        default=300,
        gt=0,
        description="Sliding window in seconds for login rate limiting.",
    )
    auth_rate_limit_verify_max: int = Field(
        default=10,
        gt=0,
        description="Maximum email verification attempts per client IP per window.",
    )
    auth_rate_limit_verify_window_seconds: int = Field(
        default=300,
        gt=0,
        description="Sliding window in seconds for email verification rate limiting.",
    )
    trust_proxy_headers: bool = Field(
        default=False,
        description="Honor X-Forwarded-For when deployed behind a trusted reverse proxy.",
    )
    cors_allowed_origins: str = Field(
        default="",
        description="Comma-separated allowed CORS origins (empty disables CORS).",
    )
    default_storage_quota_mb: int = Field(
        default=1024,
        gt=0,
        description="Default per-user storage quota in megabytes.",
    )
    embeddeddb_path: Path = Field(
        default=Path("data/embeddeddb"),
        description="Directory path where EmbeddedDB stores its pages, WAL, and lock files.",
    )
    storage_path: Path = Field(
        default=Path("data/segments"),
        description="Directory path reserved for raw ciphertext segment storage.",
    )
    max_upload_size_mb: int = Field(
        default=100,
        gt=0,
        description="Maximum permitted size in megabytes for a single object upload.",
    )
    segment_max_size_mb: int = Field(
        default=256,
        gt=0,
        description="Target maximum size in megabytes before rotating to a new segment file.",
    )
    stream_chunk_size_bytes: int = Field(
        default=65536,
        gt=0,
        description="Chunk size in bytes used when streaming uploads and downloads.",
    )
    max_multipart_part_size_mb: int = Field(
        default=100,
        gt=0,
        description="Maximum permitted size in megabytes for a single multipart upload part.",
    )
    max_multipart_size_mb: int = Field(
        default=5120,
        gt=0,
        description="Maximum permitted total assembled size in megabytes for multipart objects.",
    )
    compaction_min_dead_ratio: float = Field(
        default=0.25,
        ge=0.0,
        le=1.0,
        description="Minimum dead-byte ratio (0.0-1.0) required to trigger segment compaction.",
    )

    model_config = SettingsConfigDict(
        env_prefix="OBJECTKLOUD_",
        env_file=(PROJECT_ROOT / ".env", ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @field_validator("app_name", "app_version")
    @classmethod
    def validate_non_empty_text(cls, value: str) -> str:
        """Ensure required text settings are not empty or whitespace-only."""
        stripped = value.strip()
        if not stripped:
            raise ValueError("Value must not be empty or whitespace.")
        return stripped

    @field_validator("secret_key")
    @classmethod
    def validate_secret_key_length(cls, value: str) -> str:
        """Require a minimum 32-character signing secret."""
        if len(value.strip()) < 32:
            raise ValueError("secret_key must be at least 32 characters long.")
        return value

    @field_validator("api_v1_prefix")
    @classmethod
    def validate_api_prefix(cls, value: str) -> str:
        """Normalize and validate the API version prefix."""
        stripped = value.strip()
        if not stripped.startswith("/"):
            raise ValueError("api_v1_prefix must start with '/'.")
        normalized = stripped.rstrip("/")
        if not normalized:
            raise ValueError("api_v1_prefix cannot be root '/'.")
        return normalized

    @field_validator("embeddeddb_path", "storage_path", mode="after")
    @classmethod
    def resolve_storage_path(cls, value: Path) -> Path:
        """Anchor relative storage paths to PROJECT_ROOT regardless of working directory."""
        if not value.is_absolute():
            return (PROJECT_ROOT / value).resolve()
        return value.resolve()

    @field_validator("log_level", mode="before")
    @classmethod
    def normalize_log_level(cls, value: str | LogLevel) -> str | LogLevel:
        """Allow case-insensitive log level strings from environment variables."""
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("app_env", "log_format", mode="before")
    @classmethod
    def normalize_lowercase_enum(cls, value: str) -> str:
        """Allow case-insensitive enum strings from environment variables."""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @model_validator(mode="after")
    def validate_production_constraints(self) -> Settings:
        """Enforce safe configuration invariants for production deployments."""
        if self.app_env is AppEnvironment.PRODUCTION:
            if self.debug:
                raise ValueError("debug mode must be disabled when app_env is 'production'.")
            lowered_secret = self.secret_key.lower()
            if any(marker in lowered_secret for marker in _INSECURE_SECRET_MARKERS):
                raise ValueError("Insecure or placeholder secret_key cannot be used in production.")
            if not self.require_email_verification:
                raise ValueError("require_email_verification must be enabled in production.")
            if not self.smtp_host.strip():
                raise ValueError("smtp_host must be configured in production.")
        return self

    @property
    def admin_username_set(self) -> frozenset[str]:
        """Return normalized lowercase admin usernames configured for this server."""
        return frozenset(
            item.strip().lower() for item in self.admin_usernames.split(",") if item.strip()
        )

    @property
    def cors_origin_list(self) -> list[str]:
        """Return configured CORS origins as a cleaned list."""
        return [item.strip() for item in self.cors_allowed_origins.split(",") if item.strip()]

    def __repr__(self) -> str:
        data = self.model_dump()
        for sensitive in ("secret_key", "smtp_password"):
            if sensitive in data:
                data[sensitive] = "***REDACTED***"
        return f"Settings({data})"

    def __str__(self) -> str:
        return self.__repr__()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return a cached Settings instance loaded from environment configuration."""
    return Settings()
