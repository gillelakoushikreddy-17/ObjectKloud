"""Integration tests for the Web Drive UI, static assets, and WebCrypto protocol parity."""

from __future__ import annotations

import httpx
import pytest

from objectkloud.core.config import AppEnvironment, Settings
from objectkloud.main import create_app
from objectkloud_sdk.crypto import (
    ALGORITHM_AES_256_GCM_CHUNKED,
    DEFAULT_PBKDF2_ITERATIONS,
    GCM_NONCE_PREFIX_BYTES,
    GCM_TAG_BYTES,
    KDF_PBKDF2_SHA256,
)


@pytest.mark.anyio
async def test_web_drive_routes_and_static_assets(client: httpx.AsyncClient) -> None:
    """Verify /, /drive, and /static/* serve cleanly with security headers."""
    for route in ("/", "/drive"):
        resp = await client.get(route)
        assert resp.status_code == 200
        assert "text/html" in resp.headers["content-type"]
        assert resp.headers["x-content-type-options"] == "nosniff"
        assert resp.headers["referrer-policy"] == "no-referrer"
        assert 'content="/api/v1"' in resp.text
        assert "/static/app.js" in resp.text
        assert 'id="vault-view"' in resp.text
        assert 'id="verify-view"' in resp.text
        assert 'id="auth-email"' in resp.text
        assert 'id="bucket-visibility-pill"' in resp.text
        assert "<button" in resp.text and 'id="bucket-visibility-pill"' in resp.text
        assert 'id="lightbox-modal"' in resp.text
        assert 'id="settings-modal"' in resp.text
        assert 'id="btn-open-settings"' in resp.text
        assert 'id="settings-panel-account"' in resp.text
        assert 'id="settings-panel-security"' in resp.text
        assert 'id="settings-panel-storage"' in resp.text
        assert 'id="settings-panel-appearance"' in resp.text
        assert 'id="settings-panel-api"' in resp.text
        assert 'id="settings-panel-admin"' in resp.text
        assert 'id="btn-open-storage" class="nav-item hidden"' in resp.text
        assert "upload-passphrase" not in resp.text

    css = await client.get("/static/styles.css")
    assert css.status_code == 200
    assert "text/css" in css.headers["content-type"]

    app_js = await client.get("/static/app.js")
    assert app_js.status_code == 200
    assert "javascript" in app_js.headers["content-type"]

    prefs_js = await client.get("/static/prefs.js")
    assert prefs_js.status_code == 200
    assert "javascript" in prefs_js.headers["content-type"]

    crypto_js = await client.get("/static/crypto.js")
    assert crypto_js.status_code == 200
    assert "javascript" in crypto_js.headers["content-type"]

    # Verify browser WebCrypto parameters stay aligned with Python SDK crypto constants.
    assert ALGORITHM_AES_256_GCM_CHUNKED in crypto_js.text
    assert KDF_PBKDF2_SHA256 in crypto_js.text
    assert str(DEFAULT_PBKDF2_ITERATIONS) in crypto_js.text
    assert f"GCM_NONCE_PREFIX_BYTES = {GCM_NONCE_PREFIX_BYTES}" in crypto_js.text
    assert f"GCM_TAG_BYTES = {GCM_TAG_BYTES}" in crypto_js.text


@pytest.mark.anyio
async def test_web_drive_injects_custom_api_prefix() -> None:
    """Verify custom api_v1_prefix is reflected in the served HTML meta tag."""
    custom_app = create_app(
        Settings(
            _env_file=None,
            app_env=AppEnvironment.TESTING,
            api_v1_prefix="/custom/v1",
        )
    )
    transport = httpx.ASGITransport(app=custom_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        resp = await client.get("/")
    assert resp.status_code == 200
    assert 'content="/custom/v1"' in resp.text
