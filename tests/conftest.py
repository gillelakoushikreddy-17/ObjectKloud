"""Shared pytest fixtures for ObjectCloud unit and integration tests."""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator

import httpx
import pytest
from fastapi import FastAPI

from objectcloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings, get_settings
from objectcloud.core.logging import set_request_id
from objectcloud.main import create_app


@pytest.fixture(autouse=True)
def reset_runtime_state() -> Iterator[None]:
    """Reset cached settings and logging context between tests."""
    get_settings.cache_clear()
    set_request_id(None)
    yield
    get_settings.cache_clear()
    set_request_id(None)


@pytest.fixture
def test_settings() -> Settings:
    """Return isolated deterministic settings for tests."""
    return Settings(
        app_name="ObjectCloudTest",
        app_version="0.1.0-test",
        app_env=AppEnvironment.TESTING,
        debug=False,
        api_v1_prefix="/api/v1",
        log_level=LogLevel.INFO,
        log_format=LogFormat.CONSOLE,
    )


@pytest.fixture
def app(test_settings: Settings) -> FastAPI:
    """Return a freshly initialized FastAPI application for each test."""
    return create_app(settings=test_settings)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    """Return an HTTPX AsyncClient wired to the FastAPI app via ASGITransport."""
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as async_client:
        yield async_client
