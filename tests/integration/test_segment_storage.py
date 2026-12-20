"""Integration tests for LocalSegmentStorage streaming, rotation, and recovery."""

from __future__ import annotations

import hashlib
from pathlib import Path

import pytest

from objectkloud.core.exceptions import ObjectKloudError
from objectkloud.infrastructure.storage import LocalSegmentStorage


def test_segment_storage_appends_rotates_and_reads_ranges(tmp_path: Path) -> None:
    """Verify sequential append, segment rotation, range reads, and SHA-256 checks."""
    storage = LocalSegmentStorage(tmp_path / "segments", max_segment_size_bytes=16)

    s1 = storage.begin_write()
    s1.write_chunk(b"hello ")
    s1.write_chunk(b"world!")
    r1 = s1.commit()

    assert r1.segment_id == 1
    assert r1.offset == 0
    assert r1.length == 12
    assert r1.sha256 == hashlib.sha256(b"hello world!").hexdigest()

    # Segment 1 still has size 12 < 16, so next write appends at offset 12.
    s2 = storage.begin_write()
    s2.write_chunk(b"123456")
    r2 = s2.commit()

    assert r2.segment_id == 1
    assert r2.offset == 12
    assert r2.length == 6

    # Segment 1 is now size 18 >= 16, so next write rotates to segment 2.
    s3 = storage.begin_write()
    s3.write_chunk(b"rotated")
    r3 = s3.commit()

    assert r3.segment_id == 2
    assert r3.offset == 0
    assert r3.length == 7

    # Range read from middle of first object.
    sliced = b"".join(
        storage.iter_range(
            segment_id=r1.segment_id,
            offset=r1.offset + 6,
            length=5,
            chunk_size=2,
        )
    )
    assert sliced == b"world"
    assert storage.verify_integrity(
        segment_id=r1.segment_id,
        offset=r1.offset,
        length=r1.length,
        expected_sha256=r1.sha256,
    )


def test_segment_abort_truncates_partial_bytes_and_allows_concurrent_writes(
    tmp_path: Path,
) -> None:
    """Verify aborted write truncates cleanly and concurrent writers use separate segments."""
    storage = LocalSegmentStorage(tmp_path / "segments", max_segment_size_bytes=1024)

    first = storage.begin_write()
    first.write_chunk(b"committed-data")
    r1 = first.commit()

    # Start two concurrent writes: they acquire distinct segment files (1 and 2).
    active_a = storage.begin_write()
    active_b = storage.begin_write()

    active_a.write_chunk(b"partial-garbage-never-committed")
    active_b.write_chunk(b"concurrent-ok")

    active_a.abort()
    r_b = active_b.commit()

    # Segment 1 was truncated right back to r1's length!
    assert storage.segment_path(1).stat().st_size == r1.length
    assert r_b.segment_id == 2
    assert (
        b"".join(
            storage.iter_range(segment_id=r_b.segment_id, offset=r_b.offset, length=r_b.length)
        )
        == b"concurrent-ok"
    )


def test_segment_read_detects_missing_or_truncated_files(tmp_path: Path) -> None:
    """Verify missing or truncated segments raise ObjectKloudError('storage_corrupt')."""
    storage = LocalSegmentStorage(tmp_path / "segments", max_segment_size_bytes=1024)

    with pytest.raises(ObjectKloudError, match="missing") as exc_missing:
        list(storage.iter_range(segment_id=99, offset=0, length=5))
    assert exc_missing.value.code == "storage_corrupt"

    session = storage.begin_write()
    session.write_chunk(b"abc")
    receipt = session.commit()

    with pytest.raises(ObjectKloudError, match="truncated"):
        list(storage.iter_range(segment_id=receipt.segment_id, offset=0, length=10))


def test_writable_pool_scans_once_and_reloads_on_restart(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify begin_write uses the in-memory pool without rescanning after initialization."""
    seg_dir = tmp_path / "segments"
    storage = LocalSegmentStorage(seg_dir, max_segment_size_bytes=16)

    # First write populates the pool once; block any further directory scans.
    s1 = storage.begin_write()
    s1.write_chunk(b"12345")
    s1.commit()

    def _fail_if_rescanned() -> list[int]:
        raise AssertionError("Directory should not be rescanned after pool initialization")

    monkeypatch.setattr(storage, "_discover_segment_ids", _fail_if_rescanned)

    # Reuses segment 1, overflows to segment 2, and rotates to segment 3 without rescanning.
    s2 = storage.begin_write()
    s2.write_chunk(b"abcdefghijkl")  # 5 + 12 = 17 >= 16 (full)
    r2 = s2.commit()
    assert r2.segment_id == 1

    s3 = storage.begin_write()
    s3.write_chunk(b"new")
    r3 = s3.commit()
    assert r3.segment_id == 2

    # Simulate process restart with a fresh LocalSegmentStorage instance.
    restarted = LocalSegmentStorage(seg_dir, max_segment_size_bytes=16)
    s4 = restarted.begin_write()
    s4.write_chunk(b"-more")
    r4 = s4.commit()
    assert r4.segment_id == 2
    assert r4.offset == 3
