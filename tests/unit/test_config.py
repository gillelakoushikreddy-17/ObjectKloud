"""Unit tests for environment-based configuration loading and validation."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from objectcloud.core.config import (
    PROJECT_ROOT,
    AppEnvironment,
    LogFormat,
    LogLevel,
    Settings,
    get_settings,
)


def test_settings_default_values(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify default Settings values when no OBJECTCLOUD_* env vars are set."""
    for env_var in (
        "OBJECTCLOUD_APP_NAME",
        "OBJECTCLOUD_APP_VERSION",
        "OBJECTCLOUD_APP_ENV",
        "OBJECTCLOUD_DEBUG",
        "OBJECTCLOUD_API_V1_PREFIX",
        "OBJECTCLOUD_LOG_LEVEL",
        "OBJECTCLOUD_LOG_FORMAT",
        "OBJECTCLOUD_EMBEDDEDDB_PATH",
        "OBJECTCLOUD_STORAGE_PATH",
    ):
        monkeypatch.delenv(env_var, raising=False)

    settings = Settings(_env_file=None)

    assert settings.app_name == "ObjectCloud"
    assert settings.app_env is AppEnvironment.DEVELOPMENT
    assert settings.debug is False
    assert settings.api_v1_prefix == "/api/v1"
    assert settings.log_level is LogLevel.INFO
    assert settings.log_format is LogFormat.CONSOLE
    assert settings.embeddeddb_path == (PROJECT_ROOT / "data/embeddeddb").resolve()
    assert settings.storage_path == (PROJECT_ROOT / "data/segments").resolve()


def test_settings_loads_environment_overrides(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Verify environment variables override Settings defaults and normalize values."""
    custom_db = tmp_path / "custom_db"
    custom_segments = tmp_path / "custom_segments"

    monkeypatch.setenv("OBJECTCLOUD_APP_NAME", "ObjectCloudStaging")
    monkeypatch.setenv("OBJECTCLOUD_APP_VERSION", "1.2.3")
    monkeypatch.setenv("OBJECTCLOUD_APP_ENV", "STAGING")
    monkeypatch.setenv("OBJECTCLOUD_DEBUG", "true")
    monkeypatch.setenv("OBJECTCLOUD_API_V1_PREFIX", "/api/v1/")
    monkeypatch.setenv("OBJECTCLOUD_LOG_LEVEL", "debug")
    monkeypatch.setenv("OBJECTCLOUD_LOG_FORMAT", "JSON")
    monkeypatch.setenv("OBJECTCLOUD_EMBEDDEDDB_PATH", str(custom_db))
    monkeypatch.setenv("OBJECTCLOUD_STORAGE_PATH", str(custom_segments))

    get_settings.cache_clear()
    settings = get_settings()

    assert settings.app_name == "ObjectCloudStaging"
    assert settings.app_version == "1.2.3"
    assert settings.app_env is AppEnvironment.STAGING
    assert settings.debug is True
    assert settings.api_v1_prefix == "/api/v1"
    assert settings.log_level is LogLevel.DEBUG
    assert settings.log_format is LogFormat.JSON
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


def test_production_environment_disallows_debug_mode() -> None:
    """Verify debug=True is rejected when running in production."""
    with pytest.raises(ValidationError, match="debug mode must be disabled"):
        Settings(app_env=AppEnvironment.PRODUCTION, debug=True)

    prod_settings = Settings(app_env=AppEnvironment.PRODUCTION, debug=False)
    assert prod_settings.app_env is AppEnvironment.PRODUCTION
    assert prod_settings.debug is False
