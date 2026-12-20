"""Unit tests for multipart upload domain entities and validation rules."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime

import pytest

from objectkloud.core.exceptions import ValidationError
from objectkloud.domain.multipart import (
    CompletedPartSpec,
    MultipartPart,
    MultipartUpload,
    compute_multipart_etag,
    normalize_part_etag,
    validate_part_number,
)


def _make_part(part_number: int, payload: bytes, offset: int = 0) -> MultipartPart:
    return MultipartPart(
        part_number=part_number,
        size_bytes=len(payload),
        sha256=hashlib.sha256(payload).hexdigest(),
        segment_id=1,
        offset=offset,
        length=len(payload),
        uploaded_at=datetime.now(tz=UTC),
    )


def test_part_number_and_etag_validation() -> None:
    """Validate part number bounds and ETag normalization."""
    assert validate_part_number(1) == 1
    assert validate_part_number(10000) == 10000

    for invalid in (0, -5, 10001, True):
        with pytest.raises(ValidationError):
            validate_part_number(invalid)

    digest = hashlib.sha256(b"chunk").hexdigest()
    assert normalize_part_etag(f'"{digest.upper()}"') == digest

    with pytest.raises(ValidationError):
        normalize_part_etag("not-a-valid-sha256")


def test_compute_multipart_etag_is_deterministic() -> None:
    """Verify composite ETag reflects ordered digests and part count."""
    d1 = hashlib.sha256(b"part-one").hexdigest()
    d2 = hashlib.sha256(b"part-two").hexdigest()

    etag_12 = compute_multipart_etag([d1, d2])
    etag_21 = compute_multipart_etag([d2, d1])
    assert etag_12.endswith("-2")
    assert etag_12 != etag_21

    with pytest.raises(ValidationError):
        compute_multipart_etag([])


def test_multipart_upload_upsert_and_resolution_rules() -> None:
    """Verify part upsert ordering, overwrite replacement, and completion checks."""
    now = datetime.now(tz=UTC)
    upload = MultipartUpload(
        id=1,
        upload_id="upload-1",
        bucket_id=10,
        key="backups/archive.bin",
        owner_id=42,
        content_type="application/octet-stream",
        parts=(),
        created_at=now,
        updated_at=now,
    )

    p2_old = _make_part(2, b"old-two", offset=0)
    p1 = _make_part(1, b"one", offset=10)
    p2_new = _make_part(2, b"new-two", offset=20)

    upload = upload.with_upserted_part(p2_old, now)
    upload = upload.with_upserted_part(p1, now)
    upload = upload.with_upserted_part(p2_new, now)

    assert [p.part_number for p in upload.parts] == [1, 2]
    assert upload.total_bytes == len(b"one") + len(b"new-two")

    resolved = upload.resolve_completion_parts(
        [
            CompletedPartSpec(part_number=1, etag=f'"{p1.sha256}"'),
            CompletedPartSpec(part_number=2, etag=p2_new.sha256),
        ]
    )
    assert resolved == [p1, p2_new]

    # Out-of-order and duplicate rejection.
    with pytest.raises(ValidationError, match="strictly ascending"):
        upload.resolve_completion_parts(
            [
                CompletedPartSpec(part_number=2, etag=p2_new.sha256),
                CompletedPartSpec(part_number=1, etag=p1.sha256),
            ]
        )

    # Wrong ETag rejection.
    with pytest.raises(ValidationError, match="ETag mismatch"):
        upload.resolve_completion_parts([CompletedPartSpec(part_number=1, etag=p2_new.sha256)])

    # Missing part rejection.
    with pytest.raises(ValidationError, match="has not been uploaded"):
        upload.resolve_completion_parts([CompletedPartSpec(part_number=3, etag=p1.sha256)])
