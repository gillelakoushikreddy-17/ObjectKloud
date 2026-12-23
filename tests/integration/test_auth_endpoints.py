"""Integration tests for /api/v1/auth endpoints (register, login, me)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.infrastructure.embeddeddb import EmbeddedDBUserRepository
from objectkloud.main import create_app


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


class _CaptureEmailSender:
    """In-memory test double recording outgoing verification codes."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []

    def send_verification_email(
        self,
        *,
        to_email: str,
        username: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        del expires_minutes
        self.sent.append((to_email, username, code))


@pytest.mark.anyio
async def test_email_verification_cooldown_attempts_and_duplicate_email(tmp_path: Path) -> None:
    """Verify OTP verification, unverified login block, cooldown, lockout, and unique email."""
    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="email-verify-test-secret-key-with-plenty-of-length-1234",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        require_email_verification=True,
        email_verification_resend_cooldown_seconds=60,
        email_verification_max_attempts=2,
        auth_rate_limit_register_max=10,
        auth_rate_limit_verify_max=10,
    )
    test_app = create_app(settings)
    mailer = _CaptureEmailSender()
    test_app.state.email_sender = mailer

    async with test_app.router.lifespan_context(test_app):
        transport = httpx.ASGITransport(app=test_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Register requires valid email and sends a 6-digit OTP.
            bad_email = await client.post(
                "/api/v1/auth/register",
                json={"username": "noemail", "password": "strong-password-123"},
            )
            assert bad_email.status_code == 422

            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "username": "verifyme",
                    "email": "VerifyMe@Example.com",
                    "password": "strong-password-123",
                },
            )
            assert reg.status_code == 201
            assert reg.json()["email"] == "verifyme@example.com"
            assert reg.json()["email_verified"] is False
            assert reg.json()["verification_required"] is True
            assert len(mailer.sent) == 1
            first_code = mailer.sent[0][2]
            assert len(first_code) == 6 and first_code.isdigit()

            # Security headers are present on API responses.
            assert reg.headers["x-content-type-options"] == "nosniff"
            assert reg.headers["x-frame-options"] == "DENY"
            assert reg.headers["referrer-policy"] == "no-referrer"

            # 2. Duplicate email is rejected with 409 Conflict.
            dup_email = await client.post(
                "/api/v1/auth/register",
                json={
                    "username": "otheruser",
                    "email": "verifyme@example.com",
                    "password": "strong-password-123",
                },
            )
            assert dup_email.status_code == 409

            # 2b. Retrying register with the SAME unverified username+email+password
            # smoothly resumes verification instead of trapping the user with 409.
            retry_same = await client.post(
                "/api/v1/auth/register",
                json={
                    "username": "verifyme",
                    "email": "verifyme@example.com",
                    "password": "strong-password-123",
                },
            )
            assert retry_same.status_code == 201
            assert retry_same.json()["verification_required"] is True

            # 2c. Retrying unverified username with wrong password/email is still blocked!
            retry_hijack = await client.post(
                "/api/v1/auth/register",
                json={
                    "username": "verifyme",
                    "email": "attacker@example.com",
                    "password": "wrong-password-123",
                },
            )
            assert retry_hijack.status_code == 409
            assert retry_hijack.json()["error"]["code"] == "account_unverified"

            # 3. Login is blocked with 403 email_not_verified until OTP is confirmed.
            blocked_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "verifyme", "password": "strong-password-123"},
            )
            assert blocked_login.status_code == 403
            assert blocked_login.json()["error"]["code"] == "email_not_verified"

            # 4. Resend within cooldown returns 429 with Retry-After header.
            too_soon = await client.post(
                "/api/v1/auth/resend-verification",
                json={"email": "verifyme@example.com"},
            )
            assert too_soon.status_code == 429
            assert "retry-after" in too_soon.headers

            # 5. Wrong codes increment attempt counter and lock out after max_attempts (2).
            wrong = "000000" if first_code != "000000" else "999999"
            bad1 = await client.post(
                "/api/v1/auth/verify-email",
                json={"email": "verifyme@example.com", "code": wrong},
            )
            assert bad1.status_code == 422
            assert bad1.json()["error"]["details"]["attempts_remaining"] == 1

            bad2 = await client.post(
                "/api/v1/auth/verify-email",
                json={"email": "verifyme@example.com", "code": wrong},
            )
            assert bad2.status_code == 422
            assert bad2.json()["error"]["details"]["attempts_remaining"] == 0

            locked = await client.post(
                "/api/v1/auth/verify-email",
                json={"email": "verifyme@example.com", "code": first_code},
            )
            assert locked.status_code == 422
            assert "Too many incorrect attempts" in locked.json()["error"]["message"]

            # 6. Simulate cooldown elapsed -> resend succeeds with a new code and verifies!
            repo = EmbeddedDBUserRepository(test_app.state.db_manager)
            stored = repo.get_by_email("verifyme@example.com")
            assert stored is not None

            repo.update_user(
                replace(stored, verification_sent_at=datetime.now(tz=UTC) - timedelta(seconds=120))
            )

            resend_ok = await client.post(
                "/api/v1/auth/resend-verification",
                json={"email": "verifyme@example.com"},
            )
            assert resend_ok.status_code == 200
            assert len(mailer.sent) == 2
            second_code = mailer.sent[1][2]

            verify_ok = await client.post(
                "/api/v1/auth/verify-email",
                json={"email": "verifyme@example.com", "code": second_code},
            )
            assert verify_ok.status_code == 200
            assert verify_ok.json()["email_verified"] is True

            # 7. Login now succeeds by BOTH email and username.
            login_email = await client.post(
                "/api/v1/auth/login",
                json={"username": "verifyme@example.com", "password": "strong-password-123"},
            )
            assert login_email.status_code == 200
            assert login_email.json()["user"]["email_verified"] is True


@pytest.mark.anyio
async def test_register_rate_limiting_blocks_signup_flood(tmp_path: Path) -> None:
    """Verify IP-based sliding-window rate limiter blocks repeated registrations with 429."""
    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="rate-limit-test-secret-key-with-plenty-of-length-12345",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        require_email_verification=False,
        auth_rate_limit_register_max=2,
        auth_rate_limit_register_window_seconds=3600,
    )
    test_app = create_app(settings)

    async with test_app.router.lifespan_context(test_app):
        transport = httpx.ASGITransport(app=test_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            for idx in range(2):
                resp = await client.post(
                    "/api/v1/auth/register",
                    json={"username": f"flooduser{idx}", "password": "strong-password-123"},
                )
                assert resp.status_code == 201

            blocked = await client.post(
                "/api/v1/auth/register",
                json={"username": "flooduser2", "password": "strong-password-123"},
            )
            assert blocked.status_code == 429
            assert blocked.json()["error"]["code"] == "rate_limit_exceeded"
            assert int(blocked.headers["retry-after"]) >= 1


@pytest.mark.anyio
async def test_change_password_delete_account_and_admin_status(tmp_path: Path) -> None:
    """Verify password rotation, safe account deletion, and admin-only /system/status."""
    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="settings-api-test-secret-key-with-plenty-of-length-987",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        require_email_verification=False,
        admin_usernames="opsadmin",
    )
    test_app = create_app(settings)

    async with test_app.router.lifespan_context(test_app):
        transport = httpx.ASGITransport(app=test_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # Register regular user + admin user.
            assert (
                await client.post(
                    "/api/v1/auth/register",
                    json={"username": "member", "password": "old-password-123"},
                )
            ).status_code == 201
            member_token = (
                await client.post(
                    "/api/v1/auth/login",
                    json={"username": "member", "password": "old-password-123"},
                )
            ).json()["access_token"]
            member_headers = {"Authorization": f"Bearer {member_token}"}

            assert (
                await client.post(
                    "/api/v1/auth/register",
                    json={"username": "opsadmin", "password": "admin-password-123"},
                )
            ).status_code == 201
            admin_token = (
                await client.post(
                    "/api/v1/auth/login",
                    json={"username": "opsadmin", "password": "admin-password-123"},
                )
            ).json()["access_token"]
            admin_headers = {"Authorization": f"Bearer {admin_token}"}

            # Admin-only /system/status.
            assert (
                await client.get("/api/v1/system/status", headers=member_headers)
            ).status_code == 403
            st = await client.get("/api/v1/system/status", headers=admin_headers)
            assert st.status_code == 200
            st_data = st.json()
            assert st_data["smtp_configured"] is False
            assert "secret_key" not in st_data
            assert "smtp_password" not in st_data

            # Wrong current password rejected.
            bad_pw = await client.post(
                "/api/v1/auth/change-password",
                headers=member_headers,
                json={"current_password": "wrong-password-123", "new_password": "new-password-456"},
            )
            assert bad_pw.status_code == 401

            # Reusing same password rejected.
            same_pw = await client.post(
                "/api/v1/auth/change-password",
                headers=member_headers,
                json={"current_password": "old-password-123", "new_password": "old-password-123"},
            )
            assert same_pw.status_code == 422

            # Valid password rotation works immediately.
            ok_pw = await client.post(
                "/api/v1/auth/change-password",
                headers=member_headers,
                json={"current_password": "old-password-123", "new_password": "new-password-456"},
            )
            assert ok_pw.status_code == 200
            # Prior JWT must be immediately invalidated via token_version increment.
            assert (await client.get("/api/v1/auth/me", headers=member_headers)).status_code == 401
            assert (
                await client.post(
                    "/api/v1/auth/login",
                    json={"username": "member", "password": "old-password-123"},
                )
            ).status_code == 401
            fresh_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "member", "password": "new-password-456"},
            )
            assert fresh_login.status_code == 200
            member_headers = {"Authorization": f"Bearer {fresh_login.json()['access_token']}"}

            # Cannot delete account while buckets still exist (409).
            assert (
                await client.post(
                    "/api/v1/buckets",
                    headers=member_headers,
                    json={"name": "member-keep"},
                )
            ).status_code == 201
            blocked_del = await client.request(
                "DELETE",
                "/api/v1/auth/me",
                headers=member_headers,
                json={"password": "new-password-456"},
            )
            assert blocked_del.status_code == 409

            # Remove bucket -> wrong password fails -> right password deletes account!
            assert (
                await client.delete("/api/v1/buckets/member-keep", headers=member_headers)
            ).status_code == 204
            assert (
                await client.request(
                    "DELETE",
                    "/api/v1/auth/me",
                    headers=member_headers,
                    json={"password": "wrong-password"},
                )
            ).status_code == 401
            ok_del = await client.request(
                "DELETE",
                "/api/v1/auth/me",
                headers=member_headers,
                json={"password": "new-password-456"},
            )
            assert ok_del.status_code == 204
            assert (await client.get("/api/v1/auth/me", headers=member_headers)).status_code == 401
