"""Integration tests for centralized exception handling."""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI

from objectcloud.core.config import Settings
from objectcloud.core.exceptions import (
    AuthenticationError,
    AuthorizationError,
    ConflictError,
    NotFoundError,
    QuotaExceededError,
    ServiceUnavailableError,
    ValidationError,
)
from objectcloud.main import create_app


@pytest.fixture
def exception_app(test_settings: Settings) -> FastAPI:
    """Create an app augmented with test-only routes that raise specific exceptions."""
    application = create_app(settings=test_settings)

    @application.get("/_test/not-found")
    async def raise_not_found() -> None:
        raise NotFoundError("Bucket 'photos' was not found.", details={"bucket": "photos"})

    @application.get("/_test/conflict")
    async def raise_conflict() -> None:
        raise ConflictError("Bucket already exists.")

    @application.get("/_test/validation")
    async def raise_validation() -> None:
        raise ValidationError("Invalid bucket name.")

    @application.get("/_test/auth")
    async def raise_auth() -> None:
        raise AuthenticationError("Invalid credentials.")

    @application.get("/_test/forbidden")
    async def raise_forbidden() -> None:
        raise AuthorizationError("Access denied.")

    @application.get("/_test/quota")
    async def raise_quota() -> None:
        raise QuotaExceededError("Storage quota exceeded.")

    @application.get("/_test/unavailable")
    async def raise_unavailable() -> None:
        raise ServiceUnavailableError("Subsystem temporarily unavailable.")

    @application.get("/_test/unhandled")
    async def raise_unhandled() -> None:
        raise RuntimeError("Sensitive internal database detail should never leak")

    @application.get("/_test/query-validation")
    async def query_validation(limit: int) -> dict[str, int]:
        return {"limit": limit}

    return application


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("path", "expected_status", "expected_code", "expected_message"),
    [
        ("/_test/auth", 401, "authentication_failed", "Invalid credentials."),
        ("/_test/forbidden", 403, "forbidden", "Access denied."),
        ("/_test/not-found", 404, "not_found", "Bucket 'photos' was not found."),
        ("/_test/conflict", 409, "conflict", "Bucket already exists."),
        ("/_test/validation", 422, "validation_error", "Invalid bucket name."),
        (
            "/_test/unavailable",
            503,
            "service_unavailable",
            "Subsystem temporarily unavailable.",
        ),
        ("/_test/quota", 507, "quota_exceeded", "Storage quota exceeded."),
    ],
)
async def test_objectcloud_errors_map_to_expected_http_responses(
    exception_app: FastAPI,
    path: str,
    expected_status: int,
    expected_code: str,
    expected_message: str,
) -> None:
    """Verify ObjectCloudError subclasses return consistent structured error payloads."""
    transport = httpx.ASGITransport(app=exception_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get(path)

    assert response.status_code == expected_status
    body = response.json()
    assert body["error"]["code"] == expected_code
    assert body["error"]["message"] == expected_message


@pytest.mark.anyio
async def test_request_validation_error_uses_standard_envelope(exception_app: FastAPI) -> None:
    """Verify FastAPI request validation errors normalize into ErrorResponse."""
    transport = httpx.ASGITransport(app=exception_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/_test/query-validation?limit=not-an-int")

    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "request_validation_error"
    assert body["error"]["message"] == "Request validation failed."
    assert isinstance(body["error"]["details"], list)


@pytest.mark.anyio
async def test_unhandled_exception_returns_500_without_leaking_details(
    exception_app: FastAPI,
) -> None:
    """Verify unexpected errors return a safe 500 response without exposing internal details."""
    transport = httpx.ASGITransport(app=exception_app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/_test/unhandled")

    assert response.status_code == 500
    assert response.json() == {
        "error": {
            "code": "internal_server_error",
            "message": "An unexpected internal error occurred.",
        }
    }
    assert "Sensitive internal" not in response.text
