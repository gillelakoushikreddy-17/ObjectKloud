"""Integration tests for the React Web Drive UI, static assets, and WebCrypto protocol parity."""

from __future__ import annotations

import re
from pathlib import Path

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

REPO_ROOT = Path(__file__).resolve().parents[2]
CRYPTO_TS = REPO_ROOT / "frontend" / "src" / "lib" / "crypto.ts"


@pytest.mark.anyio
async def test_web_drive_routes_and_static_assets(client: httpx.AsyncClient) -> None:
    """Verify /, /drive, and /static/assets/* serve cleanly with security headers."""
    for route in ("/", "/drive"):
        resp = await client.get(route)
        assert resp.status_code == 200
        assert "text/html" in resp.headers["content-type"]
        assert resp.headers["x-content-type-options"] == "nosniff"
        assert resp.headers["referrer-policy"] == "no-referrer"
        assert 'content="/api/v1"' in resp.text
        assert 'id="root"' in resp.text

        js_match = re.search(r'src="(/static/assets/[^"]+\.js)"', resp.text)
        css_match = re.search(r'href="(/static/assets/[^"]+\.css)"', resp.text)
        assert js_match is not None
        assert css_match is not None

        js_resp = await client.get(js_match.group(1))
        assert js_resp.status_code == 200
        assert "javascript" in js_resp.headers["content-type"]

        css_resp = await client.get(css_match.group(1))
        assert css_resp.status_code == 200
        assert "text/css" in css_resp.headers["content-type"]

    # Verify browser WebCrypto parameters stay aligned with Python SDK crypto constants.
    crypto_src = CRYPTO_TS.read_text(encoding="utf-8")
    assert ALGORITHM_AES_256_GCM_CHUNKED in crypto_src
    assert KDF_PBKDF2_SHA256 in crypto_src
    assert str(DEFAULT_PBKDF2_ITERATIONS) in crypto_src
    assert f"GCM_NONCE_PREFIX_BYTES = {GCM_NONCE_PREFIX_BYTES}" in crypto_src
    assert f"GCM_TAG_BYTES = {GCM_TAG_BYTES}" in crypto_src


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
