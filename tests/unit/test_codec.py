"""Unit tests for EmbeddedDB JSON codec and 64-bit key hashing helpers."""

from __future__ import annotations

import pytest

from objectkloud.core.exceptions import ObjectKloudError
from objectkloud.infrastructure.embeddeddb.codec import (
    MAX_INT64,
    MIN_INT64,
    bucket_key_for,
    decode_json,
    encode_json,
)


def test_json_roundtrip_encoding() -> None:
    """Verify structured dictionaries and lists round-trip cleanly as UTF-8 bytes."""
    payload = [{"ns": "buckets", "k": "photos/holiday.jpg", "id": 42}]
    encoded = encode_json(payload)

    assert isinstance(encoded, bytes)
    assert decode_json(encoded) == payload


def test_decode_json_raises_storage_corrupt_on_invalid_bytes() -> None:
    """Verify corrupt UTF-8 or malformed JSON raises ObjectKloudError."""
    with pytest.raises(ObjectKloudError, match="Corrupt JSON payload") as exc_info:
        decode_json(b"{not-valid-json")
    assert exc_info.value.code == "storage_corrupt"

    with pytest.raises(ObjectKloudError, match="Corrupt JSON payload"):
        decode_json(b"\xff\xfe")


def test_bucket_key_for_returns_valid_signed_int64() -> None:
    """Verify hashed bucket keys are deterministic signed 64-bit ints (never bool)."""
    key_a = bucket_key_for("buckets\x00photos")
    key_b = bucket_key_for("buckets\x00photos")
    key_c = bucket_key_for("buckets\x00videos")

    assert type(key_a) is int
    assert MIN_INT64 <= key_a <= MAX_INT64
    assert key_a == key_b
    assert key_a != key_c
