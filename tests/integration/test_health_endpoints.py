"""Integration tests for /health/live and /health/ready endpoints."""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI

from objectcloud.core.config import Settings
from objectcloud.main import create_app


@pytest.mark.anyio
async def test_health_live_returns_200(client: httpx.AsyncClient) -> None:
    """Verify GET /health/live reports process liveness."""
    response = await client.get("/health/live")

    assert response.status_code == 200
    assert response.json() == {
        "status": "alive",
        "service": "ObjectCloudTest",
        "version": "0.1.0-test",
    }


@pytest.mark.anyio
async def test_health_live_stays_200_even_without_database_open(
    test_settings: Settings,
) -> None:
    """Verify /health/live performs no database checks and succeeds before lifespan."""
    unstarted_app = create_app(settings=test_settings)
    transport = httpx.ASGITransport(app=unstarted_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as raw_client:
        live_response = await raw_client.get("/health/live")
        ready_response = await raw_client.get("/health/ready")

    assert live_response.status_code == 200
    assert ready_response.status_code == 503
    assert ready_response.json()["checks"] == {
        "application": "initializing",
        "database": "closed",
    }


@pytest.mark.anyio
async def test_health_ready_returns_200_when_initialized_and_db_open(
    client: httpx.AsyncClient,
) -> None:
    """Verify GET /health/ready reports ready when app and EmbeddedDB are initialized."""
    response = await client.get("/health/ready")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "service": "ObjectCloudTest",
        "version": "0.1.0-test",
        "checks": {
            "application": "initialized",
            "database": "ready",
        },
    }


@pytest.mark.anyio
async def test_health_ready_returns_503_when_database_poisoned(
    app: FastAPI,
    client: httpx.AsyncClient,
) -> None:
    """Verify GET /health/ready returns HTTP 503 when EmbeddedDB becomes poisoned."""
    app.state.db_manager.db.is_poisoned = True

    response = await client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {
        "status": "not_ready",
        "service": "ObjectCloudTest",
        "version": "0.1.0-test",
        "checks": {
            "application": "initialized",
            "database": "poisoned",
        },
    }


@pytest.mark.anyio
async def test_health_ready_returns_503_when_shutting_down(
    app: FastAPI,
    client: httpx.AsyncClient,
) -> None:
    """Verify GET /health/ready returns HTTP 503 when the app is shutting down."""
    app.state.readiness.mark_shutting_down()

    response = await client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {
        "status": "not_ready",
        "service": "ObjectCloudTest",
        "version": "0.1.0-test",
        "checks": {
            "application": "shutting_down",
            "database": "ready",
        },
    }
