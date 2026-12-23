"""Domain entities and validation rules for ObjectKloud storage buckets."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import datetime
from enum import StrEnum

from objectkloud.core.exceptions import ConflictError, ValidationError

# DNS-safe bucket names: 3-63 chars, lowercase alphanumeric and hyphens, no leading/trailing hyphen.
_BUCKET_NAME_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]$")


class BucketVisibility(StrEnum):
    """Access visibility levels for a storage bucket."""

    PRIVATE = "private"
    PUBLIC_READ = "public_read"


def validate_bucket_name(name: str) -> str:
    """Normalize and validate an S3-style DNS-safe bucket name."""
    normalized = name.strip().lower()
    if not _BUCKET_NAME_PATTERN.fullmatch(normalized):
        raise ValidationError(
            "Bucket name must be 3-63 characters, start and end with a lowercase "
            "letter or digit, and contain only lowercase letters, digits, or '-'."
        )
    if "--" in normalized:
        raise ValidationError("Bucket name must not contain consecutive hyphens ('--').")
    return normalized


@dataclass(frozen=True, slots=True)
class Bucket:
    """Pure domain model representing an ObjectKloud storage bucket."""

    id: int
    name: str
    owner_id: int
    visibility: BucketVisibility
    object_count: int
    total_bytes: int
    created_at: datetime

    def is_owned_by(self, user_id: int) -> bool:
        """Return True if user_id is the bucket owner."""
        return self.owner_id == user_id

    def ensure_deletable(self) -> None:
        """Enforce that non-empty buckets cannot be deleted."""
        if self.object_count > 0:
            raise ConflictError(
                f"Bucket '{self.name}' is not empty and cannot be deleted.",
                details={"bucket": self.name, "object_count": self.object_count},
            )

    def with_visibility(self, visibility: BucketVisibility) -> Bucket:
        """Return an updated Bucket with a new access visibility."""
        return replace(self, visibility=visibility)

    def with_object_delta(self, *, count_delta: int, bytes_delta: int) -> Bucket:
        """Return an updated Bucket after adding or removing objects."""
        new_count = max(0, self.object_count + count_delta)
        new_bytes = max(0, self.total_bytes + bytes_delta)
        return replace(self, object_count=new_count, total_bytes=new_bytes)
