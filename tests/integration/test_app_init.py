"""Integration tests for FastAPI application initialization and EmbeddedDB lifespan."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

from objectcloud.application.health import ReadinessState
from objectcloud.core.config import AppEnvironment, Settings
from objectcloud.core.exceptions import ServiceUnavailableError
from objectcloud.infrastructure.embeddeddb import EmbeddedDBManager
from objectcloud.main import create_app


def test_create_app_initializes_isolated_state_without_opening_db(tmp_path: Path) -> None:
    """Verify create_app() wires isolated per-app state and defers DB open to lifespan."""
    settings_a = Settings(
        app_name="CloudA",
        app_version="0.1.0",
        app_env=AppEnvironment.TESTING,
        embeddeddb_path=tmp_path / "db_a",
        storage_path=tmp_path / "seg_a",
    )
    settings_b = Settings(
        app_name="CloudB",
        app_version="0.2.0",
        app_env=AppEnvironment.STAGING,
        embeddeddb_path=tmp_path / "db_b",
        storage_path=tmp_path / "seg_b",
    )

    app_a = create_app(settings=settings_a)
    app_b = create_app(settings=settings_b)

    assert isinstance(app_a, FastAPI)
    assert app_a.title == "CloudA API"
    assert app_a.state.settings is settings_a
    assert isinstance(app_a.state.readiness, ReadinessState)
    assert isinstance(app_a.state.db_manager, EmbeddedDBManager)
    assert app_a.state.readiness.is_ready is False
    assert app_a.state.db_manager.is_healthy() is False

    assert app_b.title == "CloudB API"
    assert app_b.state.settings is settings_b
    assert app_b.state.db_manager is not app_a.state.db_manager


@pytest.mark.anyio
async def test_lifespan_opens_and_closes_embeddeddb_and_updates_readiness(
    test_settings: Settings,
) -> None:
    """Verify lifespan opens EmbeddedDB on startup and closes it cleanly on shutdown."""
    application = create_app(settings=test_settings)
    transport = httpx.ASGITransport(app=application)

    async with (
        application.router.lifespan_context(application),
        httpx.AsyncClient(transport=transport, base_url="http://testserver") as client,
    ):
        assert test_settings.storage_path.is_dir()
        assert application.state.db_manager.is_healthy() is True

        response = await client.get("/health/ready")
        assert response.status_code == 200
        assert response.json()["status"] == "ready"
        assert response.json()["checks"] == {
            "application": "initialized",
            "database": "ready",
        }

    assert application.state.readiness.is_ready is False
    assert application.state.db_manager.is_healthy() is False

    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        shutdown_response = await client.get("/health/ready")
        assert shutdown_response.status_code == 503
        assert shutdown_response.json()["status"] == "not_ready"
        assert shutdown_response.json()["checks"] == {
            "application": "shutting_down",
            "database": "closed",
        }


@pytest.mark.anyio
async def test_lifespan_cleans_up_on_database_startup_failure(
    monkeypatch: pytest.MonkeyPatch,
    test_settings: Settings,
) -> None:
    """Verify startup failure propagates cleanly while ensuring shutdown cleanup runs."""
    application = create_app(settings=test_settings)

    def fail_open() -> None:
        raise ServiceUnavailableError("Simulated lock failure")

    monkeypatch.setattr(application.state.db_manager, "open", fail_open)

    with pytest.raises(ServiceUnavailableError, match="Simulated lock failure"):
        async with application.router.lifespan_context(application):
            pass

    assert application.state.readiness.is_ready is False
    assert application.state.db_manager.is_healthy() is False
