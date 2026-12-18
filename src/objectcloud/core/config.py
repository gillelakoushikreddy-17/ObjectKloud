"""Environment-based application configuration."""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from objectcloud import __version__

# Canonical project root (ObjectCloud/) used to resolve relative storage paths reliably.
PROJECT_ROOT: Path = Path(__file__).resolve().parents[3]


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
    """Application settings loaded from environment variables and optional .env files."""

    app_name: str = Field(
        default="ObjectCloud",
        description="Public service name reported in API metadata and health probes.",
    )
    app_version: str = Field(
        default=__version__,
        description="Semantic version of the ObjectCloud service.",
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
    embeddeddb_path: Path = Field(
        default=Path("data/embeddeddb"),
        description="Directory path where EmbeddedDB stores its pages, WAL, and lock files.",
    )
    storage_path: Path = Field(
        default=Path("data/segments"),
        description="Directory path reserved for raw ciphertext segment storage.",
    )

    model_config = SettingsConfigDict(
        env_prefix="OBJECTCLOUD_",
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
        if self.app_env is AppEnvironment.PRODUCTION and self.debug:
            raise ValueError("debug mode must be disabled when app_env is 'production'.")
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return a cached Settings instance loaded from environment configuration."""
    return Settings()
