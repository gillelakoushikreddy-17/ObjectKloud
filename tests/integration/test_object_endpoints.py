"""Integration tests for streaming object upload, download, range, list, and delete APIs."""

from __future__ import annotations

import hashlib
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.main import create_app


async def _register_and_login(
    client: httpx.AsyncClient,
    *,
    username: str,
    password: str = "strong-password-123",
) -> str:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"username": username, "password": password},
    )
    assert reg.status_code == 201
    login = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
    )
    assert login.status_code == 200
    return str(login.json()["access_token"])


@pytest.mark.anyio
async def test_object_upload_head_download_range_overwrite_list_and_delete(
    client: httpx.AsyncClient,
) -> None:
    """Verify full object lifecycle including streaming, Range 206, overwrite, and quota release."""
    alice_token = await _register_and_login(client, username="alice")
    bob_token = await _register_and_login(client, username="bob")
    alice_headers = {"Authorization": f"Bearer {alice_token}"}
    bob_headers = {"Authorization": f"Bearer {bob_token}"}

    # Create private and public_read buckets for Alice.
    assert (
        await client.post(
            "/api/v1/buckets",
            headers=alice_headers,
            json={"name": "alice-vault", "visibility": "private"},
        )
    ).status_code == 201
    assert (
        await client.post(
            "/api/v1/buckets",
            headers=alice_headers,
            json={"name": "alice-shared", "visibility": "public_read"},
        )
    ).status_code == 201

    # 1. Streaming upload of a nested key.
    payload = b"0123456789ABCDEFGHIJ"
    put_resp = await client.put(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers={**alice_headers, "Content-Type": "text/plain"},
        content=payload,
    )
    assert put_resp.status_code == 201
    meta = put_resp.json()
    assert meta["key"] == "2026/trips/notes.txt"
    assert meta["size_bytes"] == len(payload)
    assert meta["sha256"] == hashlib.sha256(payload).hexdigest()
    assert meta["content_type"] == "text/plain"

    # 2. HEAD metadata check.
    head_resp = await client.head(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers=alice_headers,
    )
    assert head_resp.status_code == 200
    assert head_resp.headers["content-length"] == str(len(payload))
    assert head_resp.headers["etag"] == f'"{meta["sha256"]}"'
    assert head_resp.headers["accept-ranges"] == "bytes"

    # 3. Full GET download.
    get_resp = await client.get(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers=alice_headers,
    )
    assert get_resp.status_code == 200
    assert get_resp.content == payload

    # 4. Partial GET Range requests (206 Partial Content) + 416 invalid range.
    range_resp = await client.get(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers={**alice_headers, "Range": "bytes=10-14"},
    )
    assert range_resp.status_code == 206
    assert range_resp.content == b"ABCDE"
    assert range_resp.headers["content-range"] == "bytes 10-14/20"
    assert range_resp.headers["content-length"] == "5"

    suffix_resp = await client.get(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers={**alice_headers, "Range": "bytes=-4"},
    )
    assert suffix_resp.status_code == 206
    assert suffix_resp.content == b"GHIJ"
    assert suffix_resp.headers["content-range"] == "bytes 16-19/20"

    bad_range = await client.get(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers={**alice_headers, "Range": "bytes=999-1000"},
    )
    assert bad_range.status_code == 416
    assert bad_range.headers["content-range"] == "bytes */20"

    # 5. Overwriting same key updates size and user quota by delta, keeping object_count == 1.
    new_payload = b"UPDATED"
    overwrite_resp = await client.put(
        "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
        headers=alice_headers,
        content=new_payload,
    )
    assert overwrite_resp.status_code == 201
    assert overwrite_resp.json()["size_bytes"] == len(new_payload)

    bucket_info = await client.get("/api/v1/buckets/alice-vault", headers=alice_headers)
    assert bucket_info.json()["object_count"] == 1
    assert bucket_info.json()["total_bytes"] == len(new_payload)

    me_info = await client.get("/api/v1/auth/me", headers=alice_headers)
    assert me_info.json()["used_bytes"] == len(new_payload)

    # 6. Upload second file + empty 0-byte file, then test prefix list & pagination.
    await client.put(
        "/api/v1/buckets/alice-vault/objects/2026/other/empty.bin",
        headers=alice_headers,
        content=b"",
    )
    empty_get = await client.get(
        "/api/v1/buckets/alice-vault/objects/2026/other/empty.bin",
        headers=alice_headers,
    )
    assert empty_get.status_code == 200
    assert empty_get.content == b""

    listed = await client.get(
        "/api/v1/buckets/alice-vault/objects?prefix=2026/trips/",
        headers=alice_headers,
    )
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert [obj["key"] for obj in listed.json()["objects"]] == ["2026/trips/notes.txt"]

    # 7. Ownership & public_read ACLs.
    assert (
        await client.get(
            "/api/v1/buckets/alice-vault/objects/2026/trips/notes.txt",
            headers=bob_headers,
        )
    ).status_code == 403
    assert (
        await client.put(
            "/api/v1/buckets/alice-shared/objects/hack.txt",
            headers=bob_headers,
            content=b"nope",
        )
    ).status_code == 403

    await client.put(
        "/api/v1/buckets/alice-shared/objects/readme.txt",
        headers=alice_headers,
        content=b"public-hello",
    )
    assert (
        await client.get(
            "/api/v1/buckets/alice-shared/objects/readme.txt",
            headers=bob_headers,
        )
    ).content == b"public-hello"
    assert (
        await client.delete(
            "/api/v1/buckets/alice-shared/objects/readme.txt",
            headers=bob_headers,
        )
    ).status_code == 403

    # 8. Deleting objects releases quota and bucket object_count so bucket can be deleted.
    assert (
        await client.delete(
            "/api/v1/buckets/alice-shared/objects/readme.txt",
            headers=alice_headers,
        )
    ).status_code == 204
    assert (
        await client.delete("/api/v1/buckets/alice-shared", headers=alice_headers)
    ).status_code == 204

    after_delete_me = await client.get("/api/v1/auth/me", headers=alice_headers)
    assert after_delete_me.json()["used_bytes"] == len(new_payload)


@pytest.mark.anyio
async def test_upload_enforces_max_size_and_user_quota_without_leaking_metadata(
    tmp_path: Path,
) -> None:
    """Verify 413 PayloadTooLarge (even chunked without Content-Length) and 507 QuotaExceeded."""
    tight_settings = Settings(
        app_name="TightObjectKloud",
        app_env=AppEnvironment.TESTING,
        log_format=LogFormat.CONSOLE,
        log_level=LogLevel.INFO,
        secret_key="a9f3e7b1c5d28406e1a3b5c7d9f02468a9f3e7b1c5d28406e1a3b5c7d9f02468",
        default_storage_quota_mb=1,
        max_upload_size_mb=1,
        require_email_verification=False,
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
    )
    app = create_app(settings=tight_settings)
    transport = httpx.ASGITransport(app=app)

    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=transport, base_url="http://testserver") as client,
    ):
        token = await _register_and_login(client, username="alice")
        headers = {"Authorization": f"Bearer {token}"}
        await client.post("/api/v1/buckets", headers=headers, json={"name": "box"})

        # Streaming chunked upload without Content-Length exceeding 1 MB -> 413.
        async def too_big_stream() -> AsyncIterator[bytes]:
            yield b"a" * (600 * 1024)
            yield b"b" * (600 * 1024)

        over_limit = await client.put(
            "/api/v1/buckets/box/objects/huge.bin",
            headers=headers,
            content=too_big_stream(),
        )
        assert over_limit.status_code == 413
        assert over_limit.json()["error"]["code"] == "payload_too_large"

        # No metadata was committed, and segment file was truncated back to 0 bytes!
        list_after_413 = await client.get("/api/v1/buckets/box/objects", headers=headers)
        assert list_after_413.json()["total"] == 0
        assert (tmp_path / "segments" / "segment-000001.dat").stat().st_size == 0

        # Upload 700 KB (fits in 1 MB quota), then 500 KB (exceeds remaining quota -> 507).
        ok_resp = await client.put(
            "/api/v1/buckets/box/objects/first.bin",
            headers=headers,
            content=b"x" * (700 * 1024),
        )
        assert ok_resp.status_code == 201

        quota_fail = await client.put(
            "/api/v1/buckets/box/objects/second.bin",
            headers=headers,
            content=b"y" * (500 * 1024),
        )
        assert quota_fail.status_code == 507
        assert quota_fail.json()["error"]["code"] == "quota_exceeded"

        # Crafted unsafe Content-Type header is sanitized to application/octet-stream (BUG-003).
        bad_ct = await client.put(
            "/api/v1/buckets/box/objects/safe-ct.bin",
            headers={**headers, "Content-Type": "<img src=x onerror=alert(1)>"},
            content=b"abc",
        )
        assert bad_ct.status_code == 201
        assert bad_ct.json()["content_type"] == "application/octet-stream"
