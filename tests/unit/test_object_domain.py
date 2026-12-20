"""Unit tests for object key validation and HTTP Range header parsing."""

from __future__ import annotations

import pytest

from objectkloud.core.exceptions import InvalidRangeError, ValidationError
from objectkloud.domain.objects import parse_byte_range, validate_object_key


def test_validate_object_key_accepts_nested_paths_and_rejects_unsafe_keys() -> None:
    """Verify valid hierarchical keys pass and path-traversal/control chars fail."""
    assert validate_object_key("photo.jpg") == "photo.jpg"
    assert validate_object_key("2026/trips/goa/sunset.png") == "2026/trips/goa/sunset.png"

    for bad in (
        "",
        "/leading.txt",
        "trailing/",
        "double//slash.txt",
        "folder/../secret.txt",
        "folder/./file.txt",
        "back\\slash.txt",
        "bad\x00null.txt",
        "a" * 1025,
    ):
        with pytest.raises(ValidationError):
            validate_object_key(bad)


def test_parse_byte_range_handles_standard_and_invalid_ranges() -> None:
    """Verify RFC 9110 single byte-range parsing and 416 errors."""
    assert parse_byte_range("bytes=0-4", 10) == (0, 4)
    assert parse_byte_range("bytes=5-", 10) == (5, 9)
    assert parse_byte_range("bytes=-3", 10) == (7, 9)
    assert parse_byte_range("bytes=-50", 10) == (0, 9)
    assert parse_byte_range("bytes=5-999", 10) == (5, 9)

    for bad_header in (
        "items=0-5",
        "bytes=",
        "bytes=0-1,2-3",
        "bytes=10-12",
        "bytes=5-2",
        "bytes=-0",
        "bytes=abc-def",
    ):
        with pytest.raises(InvalidRangeError) as exc_info:
            parse_byte_range(bad_header, 10)
        assert exc_info.value.details == {"total_bytes": 10}

    with pytest.raises(InvalidRangeError) as empty_exc:
        parse_byte_range("bytes=0-0", 0)
    assert empty_exc.value.details == {"total_bytes": 0}
