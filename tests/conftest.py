"""Shared pytest fixtures for ObjectKloud unit and integration tests."""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings, get_settings
from objectkloud.core.logging import set_request_id
from objectkloud.main import create_app


@pytest.fixture(autouse=True)
def reset_runtime_state() -> Iterator[None]:
    """Reset cached settings and logging context between tests."""
    get_settings.cache_clear()
    set_request_id(None)
    yield
    get_settings.cache_clear()
    set_request_id(None)


@pytest.fixture
def test_settings(tmp_path: Path) -> Settings:
    """Return isolated deterministic settings backed by tmp_path."""
    return Settings(
        app_name="ObjectKloudTest",
        app_version="0.1.0-test",
        app_env=AppEnvironment.TESTING,
        debug=False,
        api_v1_prefix="/api/v1",
        log_level=LogLevel.INFO,
        log_format=LogFormat.CONSOLE,
        secret_key="a9f3e7b1c5d28406e1a3b5c7d9f02468a9f3e7b1c5d28406e1a3b5c7d9f02468",
        access_token_expire_minutes=30,
        default_storage_quota_mb=100,
        require_email_verification=False,
        embeddeddb_path=tmp_path / "embeddeddb",
        storage_path=tmp_path / "segments",
    )


@pytest.fixture
def app(test_settings: Settings) -> FastAPI:
    """Return a freshly initialized FastAPI application for each test."""
    return create_app(settings=test_settings)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    """Return an HTTPX AsyncClient wired to a lifespan-managed FastAPI app."""
    transport = httpx.ASGITransport(app=app)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=transport, base_url="http://testserver") as async_client,
    ):
        yield async_client
