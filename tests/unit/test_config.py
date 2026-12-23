"""Unit tests for environment-based configuration loading and validation."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from objectkloud.core.config import (
    PROJECT_ROOT,
    AppEnvironment,
    LogFormat,
    LogLevel,
    Settings,
    get_settings,
)

_STRONG_PROD_KEY = "e5b8d6f1c4a298701e3b5d7f9a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6a8c"


def test_settings_default_values(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify default Settings values when no OBJECTKLOUD_* env vars are set."""
    for env_var in (
        "OBJECTKLOUD_APP_NAME",
        "OBJECTKLOUD_APP_VERSION",
        "OBJECTKLOUD_APP_ENV",
        "OBJECTKLOUD_DEBUG",
        "OBJECTKLOUD_API_V1_PREFIX",
        "OBJECTKLOUD_LOG_LEVEL",
        "OBJECTKLOUD_LOG_FORMAT",
        "OBJECTKLOUD_SECRET_KEY",
        "OBJECTKLOUD_ACCESS_TOKEN_EXPIRE_MINUTES",
        "OBJECTKLOUD_DEFAULT_STORAGE_QUOTA_MB",
        "OBJECTKLOUD_EMBEDDEDDB_PATH",
        "OBJECTKLOUD_STORAGE_PATH",
    ):
        monkeypatch.delenv(env_var, raising=False)

    settings = Settings(_env_file=None)

    assert settings.app_name == "ObjectKloud"
    assert settings.app_env is AppEnvironment.DEVELOPMENT
    assert settings.debug is False
    assert settings.api_v1_prefix == "/api/v1"
    assert settings.log_level is LogLevel.INFO
    assert settings.log_format is LogFormat.CONSOLE
    assert settings.access_token_expire_minutes == 60
    assert settings.default_storage_quota_mb == 1024
    assert settings.embeddeddb_path == (PROJECT_ROOT / "data/embeddeddb").resolve()
    assert settings.storage_path == (PROJECT_ROOT / "data/segments").resolve()


def test_settings_loads_environment_overrides(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Verify environment variables override Settings defaults and normalize values."""
    custom_db = tmp_path / "custom_db"
    custom_segments = tmp_path / "custom_segments"

    monkeypatch.setenv("OBJECTKLOUD_APP_NAME", "ObjectKloudStaging")
    monkeypatch.setenv("OBJECTKLOUD_APP_VERSION", "1.2.3")
    monkeypatch.setenv("OBJECTKLOUD_APP_ENV", "STAGING")
    monkeypatch.setenv("OBJECTKLOUD_DEBUG", "true")
    monkeypatch.setenv("OBJECTKLOUD_API_V1_PREFIX", "/api/v1/")
    monkeypatch.setenv("OBJECTKLOUD_LOG_LEVEL", "debug")
    monkeypatch.setenv("OBJECTKLOUD_LOG_FORMAT", "JSON")
    monkeypatch.setenv("OBJECTKLOUD_SECRET_KEY", _STRONG_PROD_KEY)
    monkeypatch.setenv("OBJECTKLOUD_ACCESS_TOKEN_EXPIRE_MINUTES", "90")
    monkeypatch.setenv("OBJECTKLOUD_DEFAULT_STORAGE_QUOTA_MB", "2048")
    monkeypatch.setenv("OBJECTKLOUD_EMBEDDEDDB_PATH", str(custom_db))
    monkeypatch.setenv("OBJECTKLOUD_STORAGE_PATH", str(custom_segments))

    get_settings.cache_clear()
    settings = get_settings()

    assert settings.app_name == "ObjectKloudStaging"
    assert settings.app_version == "1.2.3"
    assert settings.app_env is AppEnvironment.STAGING
    assert settings.debug is True
    assert settings.api_v1_prefix == "/api/v1"
    assert settings.log_level is LogLevel.DEBUG
    assert settings.log_format is LogFormat.JSON
    assert settings.secret_key == _STRONG_PROD_KEY
    assert settings.access_token_expire_minutes == 90
    assert settings.default_storage_quota_mb == 2048
    assert settings.embeddeddb_path == custom_db.resolve()
    assert settings.storage_path == custom_segments.resolve()


def test_relative_storage_paths_resolve_from_project_root() -> None:
    """Verify relative paths anchor to PROJECT_ROOT regardless of working directory."""
    settings = Settings(
        _env_file=None,
        embeddeddb_path=Path("var/custom_db"),
        storage_path=Path("var/custom_segments"),
    )

    assert settings.embeddeddb_path == (PROJECT_ROOT / "var/custom_db").resolve()
    assert settings.storage_path == (PROJECT_ROOT / "var/custom_segments").resolve()


def test_api_prefix_validation() -> None:
    """Verify invalid API version prefixes are rejected."""
    with pytest.raises(ValidationError, match="must start with '/'"):
        Settings(api_v1_prefix="api/v1")

    with pytest.raises(ValidationError, match="cannot be root '/'"):
        Settings(api_v1_prefix="/")


def test_blank_app_name_is_rejected() -> None:
    """Verify empty or whitespace-only app_name fails validation."""
    with pytest.raises(ValidationError, match="must not be empty"):
        Settings(app_name="   ")


def test_secret_key_length_and_redaction() -> None:
    """Verify short secret keys fail validation and valid keys are redacted in logs."""
    with pytest.raises(ValidationError, match="at least 32 characters"):
        Settings(secret_key="too-short")

    settings = Settings(secret_key=_STRONG_PROD_KEY)
    assert _STRONG_PROD_KEY not in repr(settings)
    assert _STRONG_PROD_KEY not in str(settings)
    assert "***REDACTED***" in repr(settings)


def test_production_environment_constraints() -> None:
    """Verify production enforces safe debug, secret key, email verification, and SMTP."""
    with pytest.raises(ValidationError, match="debug mode must be disabled"):
        Settings(
            app_env=AppEnvironment.PRODUCTION,
            debug=True,
            secret_key=_STRONG_PROD_KEY,
            smtp_host="smtp.example.com",
        )

    with pytest.raises(ValidationError, match="Insecure or placeholder secret_key"):
        Settings(
            app_env=AppEnvironment.PRODUCTION,
            debug=False,
            secret_key="dev-placeholder-key-that-is-longer-than-thirty-two-chars",
            smtp_host="smtp.example.com",
        )

    with pytest.raises(ValidationError, match="require_email_verification must be enabled"):
        Settings(
            app_env=AppEnvironment.PRODUCTION,
            debug=False,
            secret_key=_STRONG_PROD_KEY,
            require_email_verification=False,
            smtp_host="smtp.example.com",
        )

    with pytest.raises(ValidationError, match="smtp_host must be configured"):
        Settings(
            app_env=AppEnvironment.PRODUCTION,
            debug=False,
            secret_key=_STRONG_PROD_KEY,
            smtp_host="",
        )

    prod_settings = Settings(
        app_env=AppEnvironment.PRODUCTION,
        debug=False,
        secret_key=_STRONG_PROD_KEY,
        smtp_host="smtp.example.com",
    )
    assert prod_settings.app_env is AppEnvironment.PRODUCTION
    assert prod_settings.debug is False
    assert prod_settings.require_email_verification is True
