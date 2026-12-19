"""Integration tests for centralized API routing and versioning."""

from __future__ import annotations

import httpx
import pytest

from objectkloud.core.config import AppEnvironment, Settings
from objectkloud.main import create_app


@pytest.mark.anyio
async def test_api_v1_system_info_route(client: httpx.AsyncClient) -> None:
    """Verify /api/v1 routes are mounted and return service metadata."""
    response = await client.get("/api/v1/system/info")

    assert response.status_code == 200
    assert response.json() == {
        "service": "ObjectKloudTest",
        "version": "0.1.0-test",
        "environment": "testing",
        "api_version": "v1",
    }


@pytest.mark.anyio
async def test_api_v1_prefix_is_configurable() -> None:
    """Verify custom api_v1_prefix moves versioned endpoints while preserving /health probes."""
    custom_settings = Settings(
        app_name="CustomPrefixCloud",
        app_env=AppEnvironment.TESTING,
        api_v1_prefix="/custom/v1",
    )
    custom_app = create_app(settings=custom_settings)
    transport = httpx.ASGITransport(app=custom_app)

    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        info_response = await client.get("/custom/v1/system/info")
        old_prefix_response = await client.get("/api/v1/system/info")
        health_response = await client.get("/health/live")

    assert info_response.status_code == 200
    assert info_response.json()["service"] == "CustomPrefixCloud"
    assert old_prefix_response.status_code == 404
    assert health_response.status_code == 200


@pytest.mark.anyio
async def test_unknown_route_returns_standard_404_envelope(client: httpx.AsyncClient) -> None:
    """Verify unknown paths return a structured 404 ErrorResponse payload."""
    response = await client.get("/api/v1/nonexistent")

    assert response.status_code == 404
    assert response.json() == {
        "error": {
            "code": "http_404",
            "message": "Not Found",
        }
    }
