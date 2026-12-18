"""Integration tests for FastAPI application initialization and lifespan."""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI

from objectcloud.application.health import ReadinessState
from objectcloud.core.config import AppEnvironment, Settings
from objectcloud.main import create_app


def test_create_app_initializes_metadata_and_isolated_state() -> None:
    """Verify create_app() wires settings and readiness state per application instance."""
    settings_a = Settings(app_name="CloudA", app_version="0.1.0", app_env=AppEnvironment.TESTING)
    settings_b = Settings(app_name="CloudB", app_version="0.2.0", app_env=AppEnvironment.STAGING)

    app_a = create_app(settings=settings_a)
    app_b = create_app(settings=settings_b)

    assert isinstance(app_a, FastAPI)
    assert app_a.title == "CloudA API"
    assert app_a.version == "0.1.0"
    assert app_a.state.settings is settings_a
    assert isinstance(app_a.state.readiness, ReadinessState)
    assert app_a.state.readiness.is_ready is True

    assert app_b.title == "CloudB API"
    assert app_b.version == "0.2.0"
    assert app_b.state.settings is settings_b


@pytest.mark.anyio
async def test_lifespan_marks_readiness_not_ready_on_shutdown(test_settings: Settings) -> None:
    """Verify lifespan startup keeps app ready and shutdown marks it not ready."""
    application = create_app(settings=test_settings)
    transport = httpx.ASGITransport(app=application)

    async with (
        application.router.lifespan_context(application),
        httpx.AsyncClient(transport=transport, base_url="http://testserver") as client,
    ):
        response = await client.get("/health/ready")
        assert response.status_code == 200
        assert response.json()["status"] == "ready"

    assert application.state.readiness.is_ready is False
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        shutdown_response = await client.get("/health/ready")
        assert shutdown_response.status_code == 503
        assert shutdown_response.json()["status"] == "not_ready"
        assert shutdown_response.json()["checks"] == {"application": "shutting_down"}
