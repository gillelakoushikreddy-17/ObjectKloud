"""Application-layer object upload, download, range streaming, and deletion services."""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

from objectkloud.application.buckets import BucketRepository
from objectkloud.core.exceptions import (
    AuthorizationError,
    NotFoundError,
    PayloadTooLargeError,
    QuotaExceededError,
    ValidationError,
)
from objectkloud.domain.buckets import Bucket, BucketVisibility, validate_bucket_name
from objectkloud.domain.objects import (
    ObjectExtent,
    ObjectMetadata,
    parse_byte_range,
    validate_encryption_metadata,
    validate_object_key,
)


@dataclass(frozen=True, slots=True)
class SegmentInfo:
    """Physical segment file status snapshot used by compaction planning."""

    segment_id: int
    size_bytes: int
    is_busy: bool


@dataclass(frozen=True, slots=True)
class SegmentWriteReceipt:
    """Physical location and digest produced when committing a segment write."""

    segment_id: int
    offset: int
    length: int
    sha256: str


class SegmentWriteSession(Protocol):
    """Streaming write session for appending one object's payload to a segment file."""

    @property
    def segment_id(self) -> int:
        """Return the numeric ID of the segment file backing this write session."""
        ...

    @property
    def current_offset(self) -> int:
        """Return the byte offset where the next written byte will land."""
        ...

    def write_chunk(self, chunk: bytes) -> None:
        """Append chunk bytes sequentially to the active segment."""
        ...

    def commit(self) -> SegmentWriteReceipt:
        """Flush and fsync written bytes, returning their location and SHA-256."""
        ...

    def abort(self) -> None:
        """Roll back any partial bytes written during this failed session."""
        ...


class SegmentStorage(Protocol):
    """Port for streaming raw encrypted/binary payloads into disk segments."""

    def begin_write(self, *, force_new: bool = False) -> SegmentWriteSession:
        """Acquire a segment write session for streaming an upload or compaction."""
        ...

    def iter_range(
        self,
        *,
        segment_id: int,
        offset: int,
        length: int,
        chunk_size: int,
    ) -> Iterator[bytes]:
        """Yield slices of at most chunk_size bytes starting at physical offset."""
        ...

    def verify_integrity(
        self,
        *,
        segment_id: int,
        offset: int,
        length: int,
        expected_sha256: str,
    ) -> bool:
        """Verify stored segment slice matches expected_sha256."""
        ...

    def list_segments(self) -> list[SegmentInfo]:
        """List all segment files on disk with size and current write-busy status."""
        ...

    def try_acquire_segment_exclusive(self, segment_id: int) -> bool:
        """Exclusively reserve an idle segment file for compaction/deletion."""
        ...

    def release_segment(self, segment_id: int) -> None:
        """Release an exclusive segment reservation."""
        ...

    def delete_segment(self, segment_id: int) -> int:
        """Delete a segment file and return reclaimed byte count."""
        ...


class ObjectRepository(Protocol):
    """Port for persisting object metadata, bucket indexes, and atomic accounting."""

    def get_by_id(self, object_id: int) -> ObjectMetadata | None:
        """Return ObjectMetadata by numeric ID, or None if missing."""
        ...

    def get_by_key(self, bucket_id: int, key: str) -> ObjectMetadata | None:
        """Return ObjectMetadata by (bucket_id, key), or None if missing."""
        ...

    def list_by_bucket(
        self,
        bucket_id: int,
        *,
        prefix: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> tuple[list[ObjectMetadata], int]:
        """Return (page_of_objects, total_matching_count) for bucket_id."""
        ...

    def list_all(self) -> list[ObjectMetadata]:
        """Return all live ObjectMetadata records across all buckets."""
        ...

    def save_object_with_accounting(
        self,
        *,
        bucket_id: int,
        key: str,
        owner_id: int,
        content_type: str,
        receipt: SegmentWriteReceipt,
        timestamp: datetime,
        encryption: dict[str, str] | None = None,
        parts: tuple[ObjectExtent, ...] = (),
    ) -> ObjectMetadata:
        """Atomically save/overwrite metadata, update bucket stats, and reserve quota."""
        ...

    def update_extents_if_unchanged(
        self,
        *,
        updates: dict[int, tuple[tuple[ObjectExtent, ...], tuple[ObjectExtent, ...]]],
    ) -> int:
        """Atomically update physical extents for objects still matching old extents."""
        ...

    def delete_object_with_accounting(self, *, bucket_id: int, key: str) -> ObjectMetadata:
        """Atomically delete object metadata, decrement bucket stats, and release quota."""
        ...


@dataclass(frozen=True, slots=True)
class DownloadStream:
    """Prepared streaming download response (full 200 or partial 206)."""

    metadata: ObjectMetadata
    status_code: int
    start_offset: int
    end_offset: int
    content_length: int
    chunks: Iterator[bytes]


class ObjectService:
    """Coordinates streaming uploads, range downloads, listing, and deletion."""

    def __init__(
        self,
        *,
        bucket_repo: BucketRepository,
        object_repo: ObjectRepository,
        segment_storage: SegmentStorage,
        max_upload_size_bytes: int,
        stream_chunk_size_bytes: int,
    ) -> None:
        self._bucket_repo = bucket_repo
        self._object_repo = object_repo
        self._segment_storage = segment_storage
        self._max_upload_size_bytes = max_upload_size_bytes
        self._stream_chunk_size_bytes = stream_chunk_size_bytes

    def _require_bucket_for_write(self, bucket_name: str, caller_id: int) -> Bucket:
        clean_bucket = validate_bucket_name(bucket_name)
        bucket = self._bucket_repo.get_by_name(clean_bucket)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_bucket}' was not found.")
        if not bucket.is_owned_by(caller_id):
            raise AuthorizationError(
                f"You do not have permission to write to bucket '{clean_bucket}'."
            )
        return bucket

    def _require_bucket_for_read(self, bucket_name: str, caller_id: int) -> Bucket:
        clean_bucket = validate_bucket_name(bucket_name)
        bucket = self._bucket_repo.get_by_name(clean_bucket)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_bucket}' was not found.")
        if (
            not bucket.is_owned_by(caller_id)
            and bucket.visibility is not BucketVisibility.PUBLIC_READ
        ):
            raise AuthorizationError(
                f"You do not have permission to read from bucket '{clean_bucket}'."
            )
        return bucket

    async def upload_object(
        self,
        *,
        bucket_name: str,
        key: str,
        caller_id: int,
        caller_available_bytes: int,
        content_type: str,
        chunks: AsyncIterator[bytes],
        declared_size: int | None = None,
        encryption: dict[str, str] | None = None,
    ) -> ObjectMetadata:
        """Stream payload chunks into a segment file and atomically commit metadata."""
        clean_key = validate_object_key(key)
        clean_encryption = validate_encryption_metadata(encryption)
        bucket = self._require_bucket_for_write(bucket_name, caller_id)

        if declared_size is not None:
            if declared_size < 0:
                raise ValidationError("Content-Length must not be negative.")
            if declared_size > self._max_upload_size_bytes:
                raise PayloadTooLargeError(
                    f"Upload exceeds maximum allowed size of {self._max_upload_size_bytes} bytes.",
                    details={"max_bytes": self._max_upload_size_bytes},
                )
            existing = self._object_repo.get_by_key(bucket.id, clean_key)
            existing_size = existing.size_bytes if existing is not None else 0
            additional_needed = declared_size - existing_size
            if additional_needed > caller_available_bytes:
                raise QuotaExceededError(
                    "Storage quota exceeded.",
                    details={"requested_bytes": declared_size},
                )

        session = self._segment_storage.begin_write()
        total_written = 0
        try:
            async for chunk in chunks:
                if not chunk:
                    continue
                total_written += len(chunk)
                if total_written > self._max_upload_size_bytes:
                    raise PayloadTooLargeError(
                        "Upload exceeds maximum allowed size of "
                        f"{self._max_upload_size_bytes} bytes.",
                        details={"max_bytes": self._max_upload_size_bytes},
                    )
                session.write_chunk(chunk)
            receipt = session.commit()
        except Exception:
            session.abort()
            raise

        resolved_content_type = content_type.strip() or "application/octet-stream"
        return self._object_repo.save_object_with_accounting(
            bucket_id=bucket.id,
            key=clean_key,
            owner_id=caller_id,
            content_type=resolved_content_type,
            receipt=receipt,
            timestamp=datetime.now(tz=UTC),
            encryption=clean_encryption,
        )

    def head_object(
        self,
        *,
        bucket_name: str,
        key: str,
        caller_id: int,
    ) -> ObjectMetadata:
        """Fetch object metadata without reading payload bytes."""
        clean_key = validate_object_key(key)
        bucket = self._require_bucket_for_read(bucket_name, caller_id)
        metadata = self._object_repo.get_by_key(bucket.id, clean_key)
        if metadata is None:
            raise NotFoundError(f"Object '{clean_key}' was not found in bucket '{bucket.name}'.")
        return metadata

    def _iter_extents(
        self,
        extents: tuple[ObjectExtent, ...],
        *,
        start_offset: int,
        total_length: int,
    ) -> Iterator[bytes]:
        if total_length <= 0 or not extents:
            return
        skip = start_offset
        remaining = total_length
        for extent in extents:
            if remaining <= 0:
                break
            if skip >= extent.length:
                skip -= extent.length
                continue
            read_length = min(extent.length - skip, remaining)
            yield from self._segment_storage.iter_range(
                segment_id=extent.segment_id,
                offset=extent.offset + skip,
                length=read_length,
                chunk_size=self._stream_chunk_size_bytes,
            )
            skip = 0
            remaining -= read_length

    def download_object(
        self,
        *,
        bucket_name: str,
        key: str,
        caller_id: int,
        range_header: str | None = None,
    ) -> DownloadStream:
        """Prepare a full (200) or partial (206) streaming object download."""
        metadata = self.head_object(bucket_name=bucket_name, key=key, caller_id=caller_id)
        extents = metadata.extents()

        if range_header is not None:
            start, end = parse_byte_range(range_header, metadata.size_bytes)
            content_length = (end - start) + 1
            chunks = self._iter_extents(
                extents,
                start_offset=start,
                total_length=content_length,
            )
            return DownloadStream(
                metadata=metadata,
                status_code=206,
                start_offset=start,
                end_offset=end,
                content_length=content_length,
                chunks=chunks,
            )

        chunks = self._iter_extents(
            extents,
            start_offset=0,
            total_length=metadata.size_bytes,
        )
        end_offset = metadata.size_bytes - 1 if metadata.size_bytes > 0 else 0
        return DownloadStream(
            metadata=metadata,
            status_code=200,
            start_offset=0,
            end_offset=end_offset,
            content_length=metadata.size_bytes,
            chunks=chunks,
        )

    def list_objects(
        self,
        *,
        bucket_name: str,
        caller_id: int,
        prefix: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> tuple[list[ObjectMetadata], int]:
        """List objects inside a readable bucket with optional prefix and pagination."""
        if limit < 1 or limit > 1000:
            raise ValidationError("limit must be between 1 and 1000.")
        if offset < 0:
            raise ValidationError("offset must not be negative.")

        bucket = self._require_bucket_for_read(bucket_name, caller_id)
        return self._object_repo.list_by_bucket(
            bucket.id,
            prefix=prefix,
            limit=limit,
            offset=offset,
        )

    def delete_object(
        self,
        *,
        bucket_name: str,
        key: str,
        caller_id: int,
    ) -> ObjectMetadata:
        """Delete an object owned by the bucket owner and release its quota."""
        clean_key = validate_object_key(key)
        bucket = self._require_bucket_for_write(bucket_name, caller_id)
        return self._object_repo.delete_object_with_accounting(
            bucket_id=bucket.id,
            key=clean_key,
        )
