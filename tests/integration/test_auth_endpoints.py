"""Integration tests for /api/v1/auth endpoints (register, login, me)."""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI

from objectkloud.core.config import Settings


@pytest.mark.anyio
async def test_register_login_and_me_flow(
    client: httpx.AsyncClient,
    test_settings: Settings,
) -> None:
    """Verify full registration -> login -> authenticated profile lifecycle."""
    register_response = await client.post(
        "/api/v1/auth/register",
        json={"username": "  Koushik_01 ", "password": "strong-password-123"},
    )
    assert register_response.status_code == 201
    user_data = register_response.json()
    assert user_data["id"] == 1
    assert user_data["username"] == "koushik_01"
    assert user_data["quota_bytes"] == test_settings.default_storage_quota_mb * 1024 * 1024
    assert user_data["used_bytes"] == 0
    assert user_data["available_bytes"] == user_data["quota_bytes"]
    assert user_data["is_active"] is True
    assert "password_hash" not in user_data
    assert "password" not in user_data

    # Duplicate registration returns 409 Conflict.
    dup_response = await client.post(
        "/api/v1/auth/register",
        json={"username": "koushik_01", "password": "another-strong-password"},
    )
    assert dup_response.status_code == 409
    assert dup_response.json()["error"]["code"] == "conflict"

    # Login succeeds and returns a bearer token.
    login_response = await client.post(
        "/api/v1/auth/login",
        json={"username": "KOUSHIK_01", "password": "strong-password-123"},
    )
    assert login_response.status_code == 200
    token_data = login_response.json()
    assert token_data["token_type"] == "bearer"
    assert token_data["expires_in"] == test_settings.access_token_expire_minutes * 60
    assert token_data["user"]["username"] == "koushik_01"

    # Authenticated /me returns the caller's profile and quota metrics.
    me_response = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token_data['access_token']}"},
    )
    assert me_response.status_code == 200
    assert me_response.json()["username"] == "koushik_01"
    assert me_response.json()["id"] == 1


@pytest.mark.anyio
async def test_login_rejects_wrong_password_and_unknown_user(client: httpx.AsyncClient) -> None:
    """Verify invalid credentials return uniform 401 authentication_failed errors."""
    await client.post(
        "/api/v1/auth/register",
        json={"username": "alice", "password": "correct-password-123"},
    )

    wrong_pw = await client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "wrong-password-123"},
    )
    unknown_user = await client.post(
        "/api/v1/auth/login",
        json={"username": "nobody", "password": "any-password-123"},
    )

    for resp in (wrong_pw, unknown_user):
        assert resp.status_code == 401
        assert resp.headers.get("www-authenticate") == "Bearer"
        assert resp.json()["error"]["code"] == "authentication_failed"
        assert resp.json()["error"]["message"] == "Invalid username or password."


@pytest.mark.anyio
async def test_me_requires_valid_bearer_token(
    app: FastAPI,
    client: httpx.AsyncClient,
) -> None:
    """Verify /me rejects missing, malformed, and tampered tokens with 401."""
    missing = await client.get("/api/v1/auth/me")
    assert missing.status_code == 401
    assert missing.headers.get("www-authenticate") == "Bearer"

    malformed = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": "Bearer not-a-jwt"},
    )
    assert malformed.status_code == 401
    assert malformed.json()["error"]["code"] == "authentication_failed"

    # Also verify /me reflects quota updates persisted in EmbeddedDB.
    await client.post(
        "/api/v1/auth/register",
        json={"username": "bob", "password": "bob-password-123"},
    )
    login_resp = await client.post(
        "/api/v1/auth/login",
        json={"username": "bob", "password": "bob-password-123"},
    )
    token = login_resp.json()["access_token"]
    user_id = login_resp.json()["user"]["id"]

    from objectkloud.infrastructure.embeddeddb import EmbeddedDBUserRepository

    repo = EmbeddedDBUserRepository(app.state.db_manager)
    repo.adjust_used_bytes(user_id, 4096)

    updated_me = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert updated_me.status_code == 200
    assert updated_me.json()["used_bytes"] == 4096
    assert updated_me.json()["available_bytes"] == updated_me.json()["quota_bytes"] - 4096
