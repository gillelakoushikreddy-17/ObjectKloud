"""Integration tests for /api/v1/buckets endpoints and ownership policies."""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI

from objectkloud.infrastructure.embeddeddb import EmbeddedDBBucketRepository


async def _register_and_login(
    client: httpx.AsyncClient,
    *,
    username: str,
    password: str = "strong-password-123",
) -> tuple[int, str]:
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
    data = login.json()
    return int(data["user"]["id"]), str(data["access_token"])


@pytest.mark.anyio
async def test_bucket_endpoints_require_authentication(client: httpx.AsyncClient) -> None:
    """Verify unauthenticated bucket requests fail with 401."""
    for method, path in (
        ("GET", "/api/v1/buckets"),
        ("POST", "/api/v1/buckets"),
        ("GET", "/api/v1/buckets/photos"),
        ("DELETE", "/api/v1/buckets/photos"),
    ):
        response = await client.request(method, path)
        assert response.status_code == 401


@pytest.mark.anyio
async def test_bucket_crud_ownership_visibility_and_non_empty_guard(
    app: FastAPI,
    client: httpx.AsyncClient,
) -> None:
    """Verify bucket creation, owner listing, ACLs, and non-empty delete protection."""
    alice_id, alice_token = await _register_and_login(client, username="alice")
    _, bob_token = await _register_and_login(client, username="bob")

    alice_headers = {"Authorization": f"Bearer {alice_token}"}
    bob_headers = {"Authorization": f"Bearer {bob_token}"}

    # Alice creates a private bucket and a public_read bucket.
    priv_resp = await client.post(
        "/api/v1/buckets",
        headers=alice_headers,
        json={"name": "Alice-Photos"},
    )
    assert priv_resp.status_code == 201
    priv_data = priv_resp.json()
    assert priv_data["name"] == "alice-photos"
    assert priv_data["owner_id"] == alice_id
    assert priv_data["visibility"] == "private"
    assert priv_data["object_count"] == 0

    pub_resp = await client.post(
        "/api/v1/buckets",
        headers=alice_headers,
        json={"name": "alice-public", "visibility": "public_read"},
    )
    assert pub_resp.status_code == 201
    assert pub_resp.json()["visibility"] == "public_read"

    # Alice sees her 2 buckets sorted; Bob sees 0.
    alice_list = await client.get("/api/v1/buckets", headers=alice_headers)
    assert alice_list.status_code == 200
    assert alice_list.json()["count"] == 2
    assert [b["name"] for b in alice_list.json()["buckets"]] == [
        "alice-photos",
        "alice-public",
    ]

    bob_list = await client.get("/api/v1/buckets", headers=bob_headers)
    assert bob_list.status_code == 200
    assert bob_list.json() == {"buckets": [], "count": 0}

    # Bob discovers Alice's public_read bucket via /api/v1/buckets/public (and never private).
    pub_list = await client.get("/api/v1/buckets/public", headers=bob_headers)
    assert pub_list.status_code == 200
    assert [b["name"] for b in pub_list.json()["buckets"]] == ["alice-public"]

    # Bob cannot create a bucket using Alice's existing bucket name (409 Conflict).
    dup_resp = await client.post(
        "/api/v1/buckets",
        headers=bob_headers,
        json={"name": "alice-photos"},
    )
    assert dup_resp.status_code == 409
    assert dup_resp.json()["error"]["code"] == "conflict"

    # Bob cannot read Alice's private bucket (403 Forbidden), but can read public_read (200).
    bob_get_priv = await client.get("/api/v1/buckets/alice-photos", headers=bob_headers)
    assert bob_get_priv.status_code == 403
    assert bob_get_priv.json()["error"]["code"] == "forbidden"

    bob_get_pub = await client.get("/api/v1/buckets/alice-public", headers=bob_headers)
    assert bob_get_pub.status_code == 200
    assert bob_get_pub.json()["name"] == "alice-public"

    # Bob cannot toggle Alice's bucket visibility (403 Forbidden).
    bob_patch = await client.patch(
        "/api/v1/buckets/alice-public",
        headers=bob_headers,
        json={"visibility": "private"},
    )
    assert bob_patch.status_code == 403

    # Alice toggles alice-public -> private; Bob immediately loses read access.
    alice_to_priv = await client.patch(
        "/api/v1/buckets/alice-public",
        headers=alice_headers,
        json={"visibility": "private"},
    )
    assert alice_to_priv.status_code == 200
    assert alice_to_priv.json()["visibility"] == "private"

    assert (
        await client.get("/api/v1/buckets/alice-public", headers=bob_headers)
    ).status_code == 403

    # Alice toggles alice-public back -> public_read; Bob regains read access.
    alice_to_pub = await client.patch(
        "/api/v1/buckets/alice-public",
        headers=alice_headers,
        json={"visibility": "public_read"},
    )
    assert alice_to_pub.status_code == 200
    assert alice_to_pub.json()["visibility"] == "public_read"
    assert (
        await client.get("/api/v1/buckets/alice-public", headers=bob_headers)
    ).status_code == 200

    # Missing bucket returns 404 on PATCH.
    assert (
        await client.patch(
            "/api/v1/buckets/does-not-exist",
            headers=alice_headers,
            json={"visibility": "public_read"},
        )
    ).status_code == 404

    # Bob cannot delete Alice's bucket even if it is public_read (403 Forbidden).
    bob_del_pub = await client.delete("/api/v1/buckets/alice-public", headers=bob_headers)
    assert bob_del_pub.status_code == 403

    # Non-empty bucket cannot be deleted (409 Conflict).
    bucket_repo = EmbeddedDBBucketRepository(app.state.db_manager)
    bucket_repo.adjust_stats(priv_data["id"], count_delta=1, bytes_delta=2048)

    del_non_empty = await client.delete("/api/v1/buckets/alice-photos", headers=alice_headers)
    assert del_non_empty.status_code == 409
    assert del_non_empty.json()["error"]["code"] == "conflict"

    # Empty bucket deletes cleanly (204) and then returns 404 on fetch.
    del_empty = await client.delete("/api/v1/buckets/alice-public", headers=alice_headers)
    assert del_empty.status_code == 204

    after_del = await client.get("/api/v1/buckets/alice-public", headers=alice_headers)
    assert after_del.status_code == 404
    assert after_del.json()["error"]["code"] == "not_found"
