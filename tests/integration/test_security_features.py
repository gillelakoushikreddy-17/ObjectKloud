"""Integration tests for sessions, logout-all, email change, TOTP 2FA, and share links."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.infrastructure.security import current_totp_code
from objectkloud.main import create_app


class _CaptureMailer:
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
async def test_sessions_email_change_totp_2fa_and_share_links(tmp_path: Path) -> None:
    """Verify real multi-device sessions, OTP email change, TOTP 2FA, and share links."""
    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="full-features-test-secret-key-with-plenty-of-length-123",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        require_email_verification=False,
        auth_rate_limit_login_max=50,
        auth_rate_limit_register_max=50,
    )
    app = create_app(settings)
    mailer = _CaptureMailer()
    app.state.email_sender = mailer

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Register user + second user.
            assert (
                await client.post(
                    "/api/v1/auth/register",
                    json={
                        "username": "alice",
                        "email": "alice@old.example",
                        "password": "strong-password-123",
                    },
                )
            ).status_code == 201
            assert (
                await client.post(
                    "/api/v1/auth/register",
                    json={
                        "username": "bob",
                        "email": "bob@example.com",
                        "password": "strong-password-456",
                    },
                )
            ).status_code == 201

            # 2. Login from two devices -> list sessions -> revoke device 2 -> logout all.
            login_a = await client.post(
                "/api/v1/auth/login",
                headers={"User-Agent": "Mozilla/5.0 Macintosh Chrome/120"},
                json={"username": "alice", "password": "strong-password-123"},
            )
            assert login_a.status_code == 200
            tok_a = str(login_a.json()["access_token"])
            hdr_a = {"Authorization": f"Bearer {tok_a}"}

            login_b = await client.post(
                "/api/v1/auth/login",
                headers={"User-Agent": "Mozilla/5.0 iPhone Safari/17"},
                json={"username": "alice", "password": "strong-password-123"},
            )
            assert login_b.status_code == 200
            tok_b = str(login_b.json()["access_token"])
            hdr_b = {"Authorization": f"Bearer {tok_b}"}

            sess_resp = await client.get("/api/v1/auth/sessions", headers=hdr_a)
            assert sess_resp.status_code == 200
            sessions = sess_resp.json()["sessions"]
            assert len(sessions) == 2
            other_sid = next(s["session_id"] for s in sessions if not s["is_current"])

            assert (
                await client.delete(f"/api/v1/auth/sessions/{other_sid}", headers=hdr_a)
            ).status_code == 204
            assert (await client.get("/api/v1/auth/me", headers=hdr_b)).status_code == 401
            assert (await client.get("/api/v1/auth/me", headers=hdr_a)).status_code == 200

            # 3. Email change with OTP verification.
            bad_req = await client.post(
                "/api/v1/auth/request-email-change",
                headers=hdr_a,
                json={"new_email": "alice@new.example", "password": "wrong-password"},
            )
            assert bad_req.status_code == 401

            ok_req = await client.post(
                "/api/v1/auth/request-email-change",
                headers=hdr_a,
                json={"new_email": "alice@new.example", "password": "strong-password-123"},
            )
            assert ok_req.status_code == 200
            assert len(mailer.sent) == 1
            otp_code = mailer.sent[0][2]

            assert (
                await client.post(
                    "/api/v1/auth/confirm-email-change",
                    headers=hdr_a,
                    json={"code": "000000" if otp_code != "000000" else "999999"},
                )
            ).status_code == 422

            confirmed = await client.post(
                "/api/v1/auth/confirm-email-change",
                headers=hdr_a,
                json={"code": otp_code},
            )
            assert confirmed.status_code == 200
            assert confirmed.json()["email"] == "alice@new.example"

            # 4. TOTP 2FA setup -> enable -> login requires TOTP -> disable.
            setup = await client.post("/api/v1/auth/2fa/setup", headers=hdr_a)
            assert setup.status_code == 200
            secret = str(setup.json()["secret"])
            assert "otpauth://totp/" in setup.json()["otpauth_uri"]

            live_code = current_totp_code(secret)
            enabled = await client.post(
                "/api/v1/auth/2fa/enable",
                headers=hdr_a,
                json={"code": live_code},
            )
            assert enabled.status_code == 200
            assert enabled.json()["totp_enabled"] is True

            # Login without TOTP code fails with totp_required.
            no_totp = await client.post(
                "/api/v1/auth/login",
                json={"username": "alice@new.example", "password": "strong-password-123"},
            )
            assert no_totp.status_code == 401
            assert no_totp.json()["error"]["code"] == "totp_required"

            # Login with valid TOTP succeeds.
            with_totp = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "alice@new.example",
                    "password": "strong-password-123",
                    "totp_code": current_totp_code(secret),
                },
            )
            assert with_totp.status_code == 200
            hdr_a = {"Authorization": f"Bearer {with_totp.json()['access_token']}"}

            # 5. Expiring password-protected Share Links.
            assert (
                await client.post(
                    "/api/v1/buckets",
                    headers=hdr_a,
                    json={"name": "alice-private"},
                )
            ).status_code == 201
            assert (
                await client.put(
                    "/api/v1/buckets/alice-private/objects/secret.txt",
                    headers={
                        **hdr_a,
                        "X-ObjectKloud-Encryption": '{"algorithm":"AES-256-GCM-CHUNKED-V1"}',
                    },
                    content=b"opaque-ciphertext-bytes",
                )
            ).status_code == 201

            bob_tok = (
                await client.post(
                    "/api/v1/auth/login",
                    json={"username": "bob", "password": "strong-password-456"},
                )
            ).json()["access_token"]
            hdr_b = {"Authorization": f"Bearer {bob_tok}"}

            # Bob cannot create a share link for Alice's object.
            assert (
                await client.post(
                    "/api/v1/buckets/alice-private/shares",
                    headers=hdr_b,
                    json={"object_key": "secret.txt"},
                )
            ).status_code == 403

            share_resp = await client.post(
                "/api/v1/buckets/alice-private/shares",
                headers=hdr_a,
                json={"object_key": "secret.txt", "expires_in_hours": 24, "password": "linkpw"},
            )
            assert share_resp.status_code == 201
            share_id = str(share_resp.json()["share_id"])
            assert share_resp.json()["password_protected"] is True

            # Public metadata works without auth.
            pub_info = await client.get(f"/api/v1/public/shares/{share_id}")
            assert pub_info.status_code == 200
            assert pub_info.json()["object_name"] == "secret.txt"
            assert pub_info.json()["password_protected"] is True

            # Download requires share password.
            assert (
                await client.get(f"/api/v1/public/shares/{share_id}/download")
            ).status_code == 401
            assert (
                await client.get(
                    f"/api/v1/public/shares/{share_id}/download",
                    headers={"X-Share-Password": "wrong"},
                )
            ).status_code == 401

            dl = await client.get(
                f"/api/v1/public/shares/{share_id}/download",
                headers={"X-Share-Password": "linkpw"},
            )
            assert dl.status_code == 200
            assert dl.content == b"opaque-ciphertext-bytes"
            assert "x-objectkloud-encryption" in dl.headers

            # Download count incremented.
            listed = (await client.get("/api/v1/shares", headers=hdr_a)).json()
            assert listed["count"] == 1
            assert listed["shares"][0]["download_count"] == 1

            # Revoke share link -> 404.
            assert (
                await client.delete(f"/api/v1/shares/{share_id}", headers=hdr_a)
            ).status_code == 204
            assert (await client.get(f"/api/v1/public/shares/{share_id}")).status_code == 404

            # Dangling share link on deleted object is auto-pruned (returns 404, not 200).
            sh2 = (
                await client.post(
                    "/api/v1/buckets/alice-private/shares",
                    headers=hdr_a,
                    json={"object_key": "secret.txt"},
                )
            ).json()
            assert (
                await client.delete(
                    "/api/v1/buckets/alice-private/objects/secret.txt",
                    headers=hdr_a,
                )
            ).status_code == 204
            assert (await client.get(f"/api/v1/public/shares/{sh2['share_id']}")).status_code == 404
            assert (await client.get("/api/v1/shares", headers=hdr_a)).json()["count"] == 0

            # 6. Disable 2FA and Logout All Devices.
            disabled = await client.post(
                "/api/v1/auth/2fa/disable",
                headers=hdr_a,
                json={"password": "strong-password-123", "code": current_totp_code(secret)},
            )
            assert disabled.status_code == 200
            assert disabled.json()["totp_enabled"] is False

            la = await client.post("/api/v1/auth/logout-all", headers=hdr_a)
            assert la.status_code == 200
            assert (await client.get("/api/v1/auth/me", headers=hdr_a)).status_code == 401
