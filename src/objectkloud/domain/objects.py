"""Domain entities and validation rules for ObjectKloud stored objects and byte ranges."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from objectkloud.core.exceptions import InvalidRangeError, ValidationError

MAX_OBJECT_KEY_BYTES = 1024
_MAX_ENCRYPTION_FIELDS = 16
_MAX_ENCRYPTION_KEY_LEN = 64
_MAX_ENCRYPTION_VALUE_LEN = 1024
_FORBIDDEN_ENCRYPTION_KEYS = frozenset(
    {
        "key",
        "secret",
        "password",
        "passphrase",
        "private_key",
        "master_key",
        "encryption_key",
        "data_key",
        "raw_key",
        "plaintext_key",
    }
)


def validate_encryption_metadata(raw: dict[str, Any] | None) -> dict[str, str] | None:
    """Validate non-secret client encryption metadata and forbid key/secret material."""
    if raw is None:
        return None
    if not isinstance(raw, dict) or not raw:
        raise ValidationError("Encryption metadata must be a non-empty JSON object.")
    if len(raw) > _MAX_ENCRYPTION_FIELDS:
        raise ValidationError(
            f"Encryption metadata must not exceed {_MAX_ENCRYPTION_FIELDS} fields."
        )

    cleaned: dict[str, str] = {}
    for field_name, field_value in raw.items():
        if not isinstance(field_name, str) or not isinstance(field_value, str):
            raise ValidationError("Encryption metadata keys and values must be strings.")
        key_clean = field_name.strip()
        val_clean = field_value.strip()
        if not key_clean or not val_clean:
            raise ValidationError("Encryption metadata keys and values must not be empty.")
        if len(key_clean) > _MAX_ENCRYPTION_KEY_LEN or len(val_clean) > _MAX_ENCRYPTION_VALUE_LEN:
            raise ValidationError("Encryption metadata field exceeds maximum allowed length.")
        if key_clean.lower() in _FORBIDDEN_ENCRYPTION_KEYS:
            raise ValidationError(
                f"Zero-knowledge policy forbids sending '{key_clean}' to the server."
            )
        cleaned[key_clean] = val_clean

    if "algorithm" not in cleaned:
        raise ValidationError("Encryption metadata must include an 'algorithm' field.")
    return cleaned


def validate_object_key(key: str) -> str:
    """Validate an S3-style object key, rejecting unsafe path segments and control chars."""
    if not key or key.startswith("/") or key.endswith("/"):
        raise ValidationError("Object key must be non-empty and must not start or end with '/'.")
    if "\\" in key:
        raise ValidationError("Object key must use '/' separators, not '\\'.")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in key):
        raise ValidationError("Object key must not contain control characters.")

    segments = key.split("/")
    for segment in segments:
        if not segment or segment in {".", ".."}:
            raise ValidationError("Object key must not contain empty, '.', or '..' path segments.")

    if len(key.encode("utf-8")) > MAX_OBJECT_KEY_BYTES:
        raise ValidationError(f"Object key must not exceed {MAX_OBJECT_KEY_BYTES} UTF-8 bytes.")
    return key


def parse_byte_range(range_header: str, total_size: int) -> tuple[int, int]:
    """Parse a single HTTP 'Range: bytes=...' header into inclusive (start, end) offsets."""
    header = range_header.strip()
    if not header.lower().startswith("bytes="):
        raise InvalidRangeError(
            "Only single 'bytes=' range requests are supported.",
            details={"total_bytes": total_size},
        )

    spec = header[6:].strip()
    if not spec or "," in spec:
        raise InvalidRangeError(
            "Malformed or multi-part Range header is not supported.",
            details={"total_bytes": total_size},
        )

    if total_size <= 0:
        raise InvalidRangeError(
            "Requested range is not satisfiable for an empty object.",
            details={"total_bytes": 0},
        )

    start_str, sep, end_str = spec.partition("-")
    if not sep:
        raise InvalidRangeError(
            "Invalid byte range syntax.",
            details={"total_bytes": total_size},
        )

    if start_str == "":
        try:
            suffix_length = int(end_str)
        except ValueError as exc:
            raise InvalidRangeError(
                "Invalid suffix byte range.",
                details={"total_bytes": total_size},
            ) from exc
        if suffix_length <= 0:
            raise InvalidRangeError(
                "Suffix byte range must be positive.",
                details={"total_bytes": total_size},
            )
        start = max(0, total_size - suffix_length)
        return start, total_size - 1

    try:
        start = int(start_str)
    except ValueError as exc:
        raise InvalidRangeError(
            "Invalid byte range start offset.",
            details={"total_bytes": total_size},
        ) from exc

    if start < 0 or start >= total_size:
        raise InvalidRangeError(
            "Requested start offset is out of range.",
            details={"total_bytes": total_size},
        )

    if end_str == "":
        return start, total_size - 1

    try:
        end = int(end_str)
    except ValueError as exc:
        raise InvalidRangeError(
            "Invalid byte range end offset.",
            details={"total_bytes": total_size},
        ) from exc

    if end < start:
        raise InvalidRangeError(
            "Byte range end offset must not precede start offset.",
            details={"total_bytes": total_size},
        )

    return start, min(end, total_size - 1)


@dataclass(frozen=True, slots=True)
class ObjectExtent:
    """Physical slice of an object or part inside a single segment file."""

    segment_id: int
    offset: int
    length: int


@dataclass(frozen=True, slots=True)
class ObjectMetadata:
    """Metadata record for a stored object pointing into one or more raw disk segments."""

    id: int
    bucket_id: int
    key: str
    owner_id: int
    size_bytes: int
    sha256: str
    content_type: str
    segment_id: int
    offset: int
    length: int
    created_at: datetime
    updated_at: datetime
    encryption: dict[str, str] | None = None
    parts: tuple[ObjectExtent, ...] = ()

    @property
    def part_count(self) -> int:
        """Return the number of distinct multipart extents, or 0 for single-PUT objects."""
        return len(self.parts)

    def extents(self) -> tuple[ObjectExtent, ...]:
        """Return ordered physical extents for streaming reads and segment compaction."""
        if self.parts:
            return self.parts
        if self.length > 0:
            return (
                ObjectExtent(
                    segment_id=self.segment_id,
                    offset=self.offset,
                    length=self.length,
                ),
            )
        return ()


@dataclass(frozen=True, slots=True)
class ShareLink:
    """Expiring, optionally password-protected share link for an encrypted object."""

    id: int
    share_id: str
    bucket_id: int
    bucket_name: str
    object_key: str
    owner_id: int
    created_at: datetime
    expires_at: datetime | None = None
    password_hash: str | None = None
    download_count: int = 0

    @property
    def is_password_protected(self) -> bool:
        """Return True when download callers must supply a share password."""
        return bool(self.password_hash)

    def is_expired(self, now: datetime) -> bool:
        """Return True when the link's expiration timestamp has passed."""
        return self.expires_at is not None and self.expires_at <= now
