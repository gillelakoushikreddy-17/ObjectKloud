"""Domain entities and invariants for S3-style multipart uploads."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime

from objectkloud.core.exceptions import ValidationError
from objectkloud.domain.objects import ObjectExtent

MIN_PART_NUMBER = 1
MAX_PART_NUMBER = 10_000
_SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")


def validate_part_number(part_number: int) -> int:
    """Ensure a multipart upload part number is within [1, 10000]."""
    if (
        isinstance(part_number, bool)
        or part_number < MIN_PART_NUMBER
        or part_number > MAX_PART_NUMBER
    ):
        raise ValidationError(
            f"Part number must be an integer between {MIN_PART_NUMBER} and {MAX_PART_NUMBER}."
        )
    return part_number


def normalize_part_etag(etag: str) -> str:
    """Strip optional HTTP quotes and validate a lowercase SHA-256 hex ETag."""
    normalized = etag.strip()
    if normalized.startswith('"') and normalized.endswith('"') and len(normalized) >= 2:
        normalized = normalized[1:-1].strip()
    normalized = normalized.lower()
    if not _SHA256_HEX_RE.fullmatch(normalized):
        raise ValidationError("Part ETag must be a valid 64-character SHA-256 hex digest.")
    return normalized


def compute_multipart_etag(part_digests: Sequence[str]) -> str:
    """Compute a deterministic S3-inspired composite ETag from ordered part SHA-256 digests."""
    if not part_digests:
        raise ValidationError("At least one part digest is required to compute multipart ETag.")
    hasher = hashlib.sha256()
    for digest in part_digests:
        normalized = normalize_part_etag(digest)
        hasher.update(bytes.fromhex(normalized))
    return f"{hasher.hexdigest()}-{len(part_digests)}"


@dataclass(frozen=True, slots=True)
class MultipartPart:
    """Uploaded part stored in a segment file and tracked under a multipart upload."""

    part_number: int
    size_bytes: int
    sha256: str
    segment_id: int
    offset: int
    length: int
    uploaded_at: datetime

    def to_extent(self) -> ObjectExtent:
        """Convert this uploaded part into an immutable physical ObjectExtent."""
        return ObjectExtent(
            segment_id=self.segment_id,
            offset=self.offset,
            length=self.length,
        )


@dataclass(frozen=True, slots=True)
class CompletedPartSpec:
    """Caller-supplied (part_number, etag) confirmation item when completing an upload."""

    part_number: int
    etag: str


@dataclass(frozen=True, slots=True)
class MultipartUpload:
    """Pure domain aggregate representing an active in-progress multipart upload."""

    id: int
    upload_id: str
    bucket_id: int
    key: str
    owner_id: int
    content_type: str
    parts: tuple[MultipartPart, ...]
    created_at: datetime
    updated_at: datetime
    encryption: dict[str, str] | None = None

    def is_owned_by(self, user_id: int) -> bool:
        """Return True when user_id initiated and owns this multipart upload."""
        return self.owner_id == user_id

    @property
    def total_bytes(self) -> int:
        """Return the sum of bytes across all currently uploaded parts."""
        return sum(part.size_bytes for part in self.parts)

    def with_upserted_part(self, part: MultipartPart, timestamp: datetime) -> MultipartUpload:
        """Return an updated MultipartUpload with part inserted or replaced by part_number."""
        by_number = {existing.part_number: existing for existing in self.parts}
        by_number[part.part_number] = part
        ordered = tuple(by_number[num] for num in sorted(by_number))
        return replace(self, parts=ordered, updated_at=timestamp)

    def resolve_completion_parts(
        self,
        specs: Sequence[CompletedPartSpec],
    ) -> list[MultipartPart]:
        """Validate ascending part order, presence, and ETag match for completion."""
        if not specs:
            raise ValidationError(
                "At least one part must be provided to complete a multipart upload."
            )

        by_number = {part.part_number: part for part in self.parts}
        resolved: list[MultipartPart] = []
        previous_number = 0

        for spec in specs:
            part_num = validate_part_number(spec.part_number)
            if part_num <= previous_number:
                raise ValidationError(
                    "Multipart completion parts must be strictly ascending without duplicates.",
                    code="invalid_part_order",
                )
            previous_number = part_num

            stored_part = by_number.get(part_num)
            if stored_part is None:
                raise ValidationError(
                    f"Part {part_num} has not been uploaded for upload '{self.upload_id}'.",
                    code="invalid_part",
                )

            expected_etag = normalize_part_etag(spec.etag)
            if stored_part.sha256 != expected_etag:
                raise ValidationError(
                    f"ETag mismatch for part {part_num}.",
                    code="invalid_part",
                    details={"part_number": part_num},
                )
            resolved.append(stored_part)

        return resolved
