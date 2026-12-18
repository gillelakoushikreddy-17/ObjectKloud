"""Integration tests for /health/live and /health/ready endpoints."""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI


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
async def test_health_ready_returns_200_when_initialized(client: httpx.AsyncClient) -> None:
    """Verify GET /health/ready reports ready after application initialization."""
    response = await client.get("/health/ready")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "service": "ObjectCloudTest",
        "version": "0.1.0-test",
        "checks": {"application": "initialized"},
    }


@pytest.mark.anyio
async def test_health_ready_returns_503_when_not_ready(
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
        "checks": {"application": "shutting_down"},
    }
