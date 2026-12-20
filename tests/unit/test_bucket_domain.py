"""Unit tests for Bucket domain model, naming rules, and invariants."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from objectkloud.core.exceptions import ConflictError, ValidationError
from objectkloud.domain.buckets import (
    Bucket,
    BucketVisibility,
    validate_bucket_name,
)


def test_validate_bucket_name_normalizes_and_enforces_dns_rules() -> None:
    """Verify bucket name normalization and rejection of invalid DNS-like names."""
    assert validate_bucket_name("  My-Photos-2026 ") == "my-photos-2026"
    assert validate_bucket_name("abc") == "abc"

    for invalid in (
        "",
        "ab",
        "-leading",
        "trailing-",
        "two--hyphens",
        "has space",
        "bad.dot",
        "bad_underscore",
        "a" * 64,
    ):
        with pytest.raises(ValidationError):
            validate_bucket_name(invalid)


def test_bucket_ownership_stats_and_deletion_guard() -> None:
    """Verify Bucket ownership check, stats delta, and non-empty deletion guard."""
    empty_bucket = Bucket(
        id=1,
        name="photos",
        owner_id=10,
        visibility=BucketVisibility.PRIVATE,
        object_count=0,
        total_bytes=0,
        created_at=datetime.now(tz=UTC),
    )

    assert empty_bucket.is_owned_by(10) is True
    assert empty_bucket.is_owned_by(99) is False
    empty_bucket.ensure_deletable()

    non_empty = empty_bucket.with_object_delta(count_delta=2, bytes_delta=4096)
    assert non_empty.object_count == 2
    assert non_empty.total_bytes == 4096

    with pytest.raises(ConflictError, match="not empty"):
        non_empty.ensure_deletable()

    emptied = non_empty.with_object_delta(count_delta=-2, bytes_delta=-5000)
    assert emptied.object_count == 0
    assert emptied.total_bytes == 0
    emptied.ensure_deletable()
