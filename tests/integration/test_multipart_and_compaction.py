"""Integration tests for multipart uploads and segment compaction."""

from __future__ import annotations

import hashlib
from pathlib import Path

import httpx
import pytest

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.main import create_app


async def _auth_headers(
    client: httpx.AsyncClient,
    *,
    username: str,
    password: str = "strong-password-123",
) -> dict[str, str]:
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
    token = str(login.json()["access_token"])
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.anyio
async def test_multipart_upload_lifecycle_range_and_abort(
    client: httpx.AsyncClient,
) -> None:
    """Verify multipart initiate, out-of-order parts, complete, 206 range, and abort."""
    alice_headers = await _auth_headers(client, username="alice-mp")
    bob_headers = await _auth_headers(client, username="bob-mp")

    assert (
        await client.post(
            "/api/v1/buckets",
            headers=alice_headers,
            json={"name": "alice-mp-bucket", "visibility": "private"},
        )
    ).status_code == 201

    # 1. Initiate multipart upload.
    init_resp = await client.post(
        "/api/v1/buckets/alice-mp-bucket/uploads",
        headers=alice_headers,
        json={"key": "videos/clip.bin", "content_type": "video/mp4"},
    )
    assert init_resp.status_code == 201
    upload_id = str(init_resp.json()["upload_id"])

    # Bob cannot access or upload parts to Alice's upload.
    bob_get = await client.get(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}",
        headers=bob_headers,
    )
    assert bob_get.status_code == 403

    # 2. Upload part 2 first, part 1 second, then overwrite part 2.
    p2_bad = b"WRONG-PART-2"
    p1 = b"0123456789"
    p2 = b"ABCDEFGHIJ"
    p3 = b"klmno"

    assert (
        await client.put(
            f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}/parts/2",
            headers=alice_headers,
            content=p2_bad,
        )
    ).status_code == 200

    p1_resp = await client.put(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}/parts/1",
        headers=alice_headers,
        content=p1,
    )
    assert p1_resp.status_code == 200
    p1_etag = str(p1_resp.json()["etag"])
    assert p1_resp.headers["etag"] == f'"{p1_etag}"'

    p2_resp = await client.put(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}/parts/2",
        headers=alice_headers,
        content=p2,
    )
    assert p2_resp.status_code == 200
    p2_etag = str(p2_resp.json()["etag"])

    p3_resp = await client.put(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}/parts/3",
        headers=alice_headers,
        content=p3,
    )
    assert p3_resp.status_code == 200
    p3_etag = str(p3_resp.json()["etag"])

    # List & inspect active uploads.
    list_resp = await client.get(
        "/api/v1/buckets/alice-mp-bucket/uploads",
        headers=alice_headers,
    )
    assert list_resp.status_code == 200
    assert list_resp.json()["count"] == 1
    assert list_resp.json()["uploads"][0]["part_count"] == 3

    # Reject bad ETag during completion without deleting session.
    bad_complete = await client.post(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}/complete",
        headers=alice_headers,
        json={"parts": [{"part_number": 1, "etag": p2_etag}]},
    )
    assert bad_complete.status_code == 422

    # 3. Complete multipart upload with valid ETags.
    complete_resp = await client.post(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}/complete",
        headers=alice_headers,
        json={
            "parts": [
                {"part_number": 1, "etag": p1_etag},
                {"part_number": 2, "etag": p2_etag},
                {"part_number": 3, "etag": p3_etag},
            ]
        },
    )
    assert complete_resp.status_code == 200
    meta = complete_resp.json()
    assert meta["size_bytes"] == len(p1 + p2 + p3)
    assert meta["part_count"] == 3
    assert meta["sha256"].endswith("-3")

    # Active upload session should now be gone.
    assert (
        await client.get(
            f"/api/v1/buckets/alice-mp-bucket/uploads/{upload_id}",
            headers=alice_headers,
        )
    ).status_code == 404

    # 4. Full GET and cross-part 206 Range GET.
    full_get = await client.get(
        "/api/v1/buckets/alice-mp-bucket/objects/videos/clip.bin",
        headers=alice_headers,
    )
    assert full_get.status_code == 200
    assert full_get.content == p1 + p2 + p3

    cross_range = await client.get(
        "/api/v1/buckets/alice-mp-bucket/objects/videos/clip.bin",
        headers={**alice_headers, "Range": "bytes=7-21"},
    )
    assert cross_range.status_code == 206
    assert cross_range.headers["content-range"] == "bytes 7-21/25"
    assert cross_range.content == (p1 + p2 + p3)[7:22]

    # Verify user quota reflects committed object.
    me = (await client.get("/api/v1/auth/me", headers=alice_headers)).json()
    assert me["used_bytes"] == 25

    # 5. Initiate & abort a second upload.
    init2 = await client.post(
        "/api/v1/buckets/alice-mp-bucket/uploads",
        headers=alice_headers,
        json={"key": "videos/aborted.bin"},
    )
    assert init2.status_code == 201
    abort_id = str(init2.json()["upload_id"])

    abort_resp = await client.delete(
        f"/api/v1/buckets/alice-mp-bucket/uploads/{abort_id}",
        headers=alice_headers,
    )
    assert abort_resp.status_code == 204
    assert (
        await client.get(
            f"/api/v1/buckets/alice-mp-bucket/uploads/{abort_id}",
            headers=alice_headers,
        )
    ).status_code == 404


@pytest.mark.anyio
async def test_segment_compaction_reclaims_dead_bytes_and_preserves_live_objects_and_parts(
    tmp_path: Path,
) -> None:
    """Verify online compaction reclaims dead space without breaking objects or active uploads."""
    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="compaction-test-secret-key-with-plenty-of-length-1234",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        segment_max_size_mb=10,
        compaction_min_dead_ratio=0.25,
        admin_usernames="compactor",
        require_email_verification=False,
    )
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            headers = await _auth_headers(client, username="compactor")
            regular_headers = await _auth_headers(client, username="regular")

            admin_me = await client.get("/api/v1/auth/me", headers=headers)
            assert admin_me.status_code == 200
            assert admin_me.json()["is_admin"] is True

            regular_me = await client.get("/api/v1/auth/me", headers=regular_headers)
            assert regular_me.status_code == 200
            assert regular_me.json()["is_admin"] is False

            assert (
                await client.get("/api/v1/system/storage/stats", headers=regular_headers)
            ).status_code == 403
            assert (
                await client.post(
                    "/api/v1/system/storage/compact",
                    headers=regular_headers,
                    json={"force": True},
                )
            ).status_code == 403

            assert (
                await client.post(
                    "/api/v1/buckets",
                    headers=headers,
                    json={"name": "compact-vault"},
                )
            ).status_code == 201

            dead_a = b"A" * 4096
            live_b = b"B" * 1024
            dead_c = b"C" * 4096
            part_live = b"P" * 512

            assert (
                await client.put(
                    "/api/v1/buckets/compact-vault/objects/a.bin",
                    headers=headers,
                    content=dead_a,
                )
            ).status_code == 201
            assert (
                await client.put(
                    "/api/v1/buckets/compact-vault/objects/b.bin",
                    headers=headers,
                    content=live_b,
                )
            ).status_code == 201
            assert (
                await client.put(
                    "/api/v1/buckets/compact-vault/objects/c.bin",
                    headers=headers,
                    content=dead_c,
                )
            ).status_code == 201

            # Initiate an in-progress multipart upload whose Part 1 must survive compaction.
            mp_init = await client.post(
                "/api/v1/buckets/compact-vault/uploads",
                headers=headers,
                json={"key": "in-flight.bin"},
            )
            assert mp_init.status_code == 201
            upload_id = str(mp_init.json()["upload_id"])
            part_resp = await client.put(
                f"/api/v1/buckets/compact-vault/uploads/{upload_id}/parts/1",
                headers=headers,
                content=part_live,
            )
            assert part_resp.status_code == 200
            part_etag = str(part_resp.json()["etag"])

            # Delete A and C so segment 1 becomes heavily fragmented (>80% dead).
            assert (
                await client.delete("/api/v1/buckets/compact-vault/objects/a.bin", headers=headers)
            ).status_code == 204
            assert (
                await client.delete("/api/v1/buckets/compact-vault/objects/c.bin", headers=headers)
            ).status_code == 204

            stats_before = (
                await client.get("/api/v1/system/storage/stats", headers=headers)
            ).json()
            assert stats_before["total_live_bytes"] == len(live_b) + len(part_live)
            assert stats_before["total_dead_bytes"] == len(dead_a) + len(dead_c)
            assert stats_before["segments"][0]["eligible_for_compaction"] is True

            # Trigger compaction.
            compact_resp = await client.post(
                "/api/v1/system/storage/compact",
                headers=headers,
                json={"force": False},
            )
            assert compact_resp.status_code == 200
            result = compact_resp.json()
            assert result["compacted_segments"] == 1
            assert result["deleted_segments"] == 1
            assert result["reclaimed_bytes"] == (
                len(dead_a) + len(live_b) + len(dead_c) + len(part_live)
            )
            assert result["rewritten_bytes"] == len(live_b) + len(part_live)
            assert result["updated_objects"] == 1
            assert result["updated_multipart_parts"] == 1
            assert not (tmp_path / "segments" / "segment-000001.dat").exists()

            # Stats after compaction should report zero dead bytes.
            stats_after = (await client.get("/api/v1/system/storage/stats", headers=headers)).json()
            assert stats_after["total_dead_bytes"] == 0
            assert stats_after["total_file_bytes"] == len(live_b) + len(part_live)

            # Live object B is intact.
            b_download = await client.get(
                "/api/v1/buckets/compact-vault/objects/b.bin",
                headers=headers,
            )
            assert b_download.status_code == 200
            assert b_download.content == live_b
            assert b_download.headers["etag"] == f'"{hashlib.sha256(live_b).hexdigest()}"'

            # In-flight multipart upload still completes and downloads cleanly after compaction!
            complete = await client.post(
                f"/api/v1/buckets/compact-vault/uploads/{upload_id}/complete",
                headers=headers,
                json={"parts": [{"part_number": 1, "etag": part_etag}]},
            )
            assert complete.status_code == 200

            mp_download = await client.get(
                "/api/v1/buckets/compact-vault/objects/in-flight.bin",
                headers=headers,
            )
            assert mp_download.status_code == 200
            assert mp_download.content == part_live

            # Deleting a bucket with an active multipart upload must fail with 409 (BUG-002).
            assert (
                await client.post(
                    "/api/v1/buckets",
                    headers=headers,
                    json={"name": "active-mp-guard"},
                )
            ).status_code == 201
            mp2 = await client.post(
                "/api/v1/buckets/active-mp-guard/uploads",
                headers=headers,
                json={"key": "orphan.bin"},
            )
            assert mp2.status_code == 201
            mp2_id = str(mp2.json()["upload_id"])
            assert (
                await client.delete("/api/v1/buckets/active-mp-guard", headers=headers)
            ).status_code == 409
            assert (
                await client.delete(
                    f"/api/v1/buckets/active-mp-guard/uploads/{mp2_id}",
                    headers=headers,
                )
            ).status_code == 204
            assert (
                await client.delete("/api/v1/buckets/active-mp-guard", headers=headers)
            ).status_code == 204


@pytest.mark.anyio
async def test_compaction_guard_preserves_segment_on_concurrent_multipart_complete(
    tmp_path: Path,
) -> None:
    """Verify compaction never deletes old_seg if a multipart upload completes mid-compaction."""
    from objectkloud.application.compaction import CompactionService
    from objectkloud.domain.multipart import CompletedPartSpec
    from objectkloud.domain.objects import ObjectExtent
    from objectkloud.infrastructure.embeddeddb import (
        EmbeddedDBBucketRepository,
        EmbeddedDBMultipartRepository,
        EmbeddedDBObjectRepository,
        EmbeddedDBUserRepository,
    )

    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="compaction-race-test-secret-key-with-plenty-of-length-12",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        segment_max_size_mb=10,
        compaction_min_dead_ratio=0.25,
        admin_usernames="racer",
        require_email_verification=False,
    )
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            headers = await _auth_headers(client, username="racer")
            assert (
                await client.post(
                    "/api/v1/buckets",
                    headers=headers,
                    json={"name": "race-bucket"},
                )
            ).status_code == 201

            # Upload dead object (4 KB) + 1 in-flight multipart part (1 KB) in segment 1.
            assert (
                await client.put(
                    "/api/v1/buckets/race-bucket/objects/dead.bin",
                    headers=headers,
                    content=b"D" * 4096,
                )
            ).status_code == 201
            up = await client.post(
                "/api/v1/buckets/race-bucket/uploads",
                headers=headers,
                json={"key": "concurrent.bin"},
            )
            upload_id = str(up.json()["upload_id"])
            part_payload = b"L" * 1024
            part_resp = await client.put(
                f"/api/v1/buckets/race-bucket/uploads/{upload_id}/parts/1",
                headers=headers,
                content=part_payload,
            )
            part_etag = str(part_resp.json()["etag"])
            assert (
                await client.delete("/api/v1/buckets/race-bucket/objects/dead.bin", headers=headers)
            ).status_code == 204

            # Wrap multipart_repo.update_part_extents_if_unchanged to complete the upload
            # right before rebinding, simulating a concurrent complete_upload() mid-compaction.
            dbm = app.state.db_manager
            user_repo = EmbeddedDBUserRepository(dbm)
            bucket_repo = EmbeddedDBBucketRepository(dbm)
            obj_repo = EmbeddedDBObjectRepository(dbm, user_repo=user_repo, bucket_repo=bucket_repo)
            mp_repo = EmbeddedDBMultipartRepository(dbm, object_repo=obj_repo)
            orig_update_parts = mp_repo.update_part_extents_if_unchanged

            def racing_update_parts(
                *,
                updates: dict[tuple[int, int], tuple[ObjectExtent, ObjectExtent]],
            ) -> int:
                upload = mp_repo.get_by_upload_id(upload_id)
                if upload is not None:
                    selected = upload.resolve_completion_parts(
                        [CompletedPartSpec(part_number=1, etag=part_etag)]
                    )
                    mp_repo.complete_upload(
                        upload_id=upload_id,
                        selected_parts=selected,
                        composite_etag=f"{part_etag}-1",
                        timestamp=upload.created_at,
                    )
                return orig_update_parts(updates=updates)

            mp_repo.update_part_extents_if_unchanged = racing_update_parts  # type: ignore[method-assign]
            compactor = CompactionService(
                object_repo=obj_repo,
                multipart_repo=mp_repo,
                segment_storage=app.state.segment_storage,
                min_dead_ratio=0.25,
            )
            res = compactor.compact(force=False)
            assert res.compacted_segments == 0
            assert res.deleted_segments == 0
            assert (tmp_path / "segments" / "segment-000001.dat").exists()

            # Crucial invariant: completed object is intact and downloads cleanly!
            dl = await client.get(
                "/api/v1/buckets/race-bucket/objects/concurrent.bin",
                headers=headers,
            )
            assert dl.status_code == 200
            assert dl.content == part_payload
