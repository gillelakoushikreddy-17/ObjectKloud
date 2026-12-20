"""Application-layer multipart upload orchestration services and repository port."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Sequence
from datetime import UTC, datetime
from typing import Protocol

from objectkloud.application.buckets import BucketRepository
from objectkloud.application.objects import SegmentStorage
from objectkloud.core.exceptions import (
    AuthorizationError,
    NotFoundError,
    PayloadTooLargeError,
    QuotaExceededError,
    ValidationError,
)
from objectkloud.domain.buckets import Bucket, validate_bucket_name
from objectkloud.domain.multipart import (
    CompletedPartSpec,
    MultipartPart,
    MultipartUpload,
    compute_multipart_etag,
    validate_part_number,
)
from objectkloud.domain.objects import (
    ObjectExtent,
    ObjectMetadata,
    validate_encryption_metadata,
    validate_object_key,
)


class MultipartRepository(Protocol):
    """Port for persisting active multipart upload sessions and completing uploads."""

    def get_by_upload_id(self, upload_id: str) -> MultipartUpload | None:
        """Return MultipartUpload by upload_id, or None if missing."""
        ...

    def list_by_bucket(self, bucket_id: int) -> list[MultipartUpload]:
        """List active multipart uploads in bucket_id."""
        ...

    def list_all(self) -> list[MultipartUpload]:
        """List all active multipart uploads across all buckets."""
        ...

    def create_upload(
        self,
        *,
        upload_id: str,
        bucket_id: int,
        key: str,
        owner_id: int,
        content_type: str,
        timestamp: datetime,
        encryption: dict[str, str] | None = None,
    ) -> MultipartUpload:
        """Persist a new multipart upload session."""
        ...

    def upsert_part(
        self,
        *,
        upload_id: str,
        part: MultipartPart,
        timestamp: datetime,
    ) -> MultipartUpload:
        """Record or overwrite a part on an active multipart upload."""
        ...

    def delete_upload(self, upload_id: str) -> MultipartUpload:
        """Delete an active multipart upload session."""
        ...

    def complete_upload(
        self,
        *,
        upload_id: str,
        selected_parts: Sequence[MultipartPart],
        composite_etag: str,
        timestamp: datetime,
    ) -> ObjectMetadata:
        """Atomically promote selected parts into an ObjectMetadata and delete session."""
        ...

    def update_part_extents_if_unchanged(
        self,
        *,
        updates: dict[tuple[int, int], tuple[ObjectExtent, ObjectExtent]],
    ) -> int:
        """Atomically rebind compacted part pointers still matching old extents."""
        ...


class MultipartService:
    """Coordinates initiate, part upload, listing, completion, and abort flows."""

    def __init__(
        self,
        *,
        bucket_repo: BucketRepository,
        multipart_repo: MultipartRepository,
        segment_storage: SegmentStorage,
        max_part_size_bytes: int,
        max_multipart_size_bytes: int,
    ) -> None:
        self._bucket_repo = bucket_repo
        self._multipart_repo = multipart_repo
        self._segment_storage = segment_storage
        self._max_part_size_bytes = max_part_size_bytes
        self._max_multipart_size_bytes = max_multipart_size_bytes

    def _require_bucket_owned(self, bucket_name: str, caller_id: int) -> Bucket:
        clean_bucket = validate_bucket_name(bucket_name)
        bucket = self._bucket_repo.get_by_name(clean_bucket)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_bucket}' was not found.")
        if not bucket.is_owned_by(caller_id):
            raise AuthorizationError(
                f"You do not have permission to access uploads for bucket '{clean_bucket}'."
            )
        return bucket

    def _require_upload_for_caller(
        self,
        bucket_name: str,
        upload_id: str,
        caller_id: int,
    ) -> tuple[Bucket, MultipartUpload]:
        bucket = self._require_bucket_owned(bucket_name, caller_id)
        clean_upload_id = upload_id.strip()
        if not clean_upload_id:
            raise ValidationError("upload_id must not be empty.")
        upload = self._multipart_repo.get_by_upload_id(clean_upload_id)
        if upload is None or upload.bucket_id != bucket.id:
            raise NotFoundError(
                f"Multipart upload '{clean_upload_id}' was not found in bucket '{bucket.name}'."
            )
        if not upload.is_owned_by(caller_id):
            raise AuthorizationError("You do not have permission to modify this multipart upload.")
        return bucket, upload

    def initiate_upload(
        self,
        *,
        bucket_name: str,
        key: str,
        caller_id: int,
        content_type: str = "application/octet-stream",
        encryption: dict[str, str] | None = None,
    ) -> MultipartUpload:
        """Create a new multipart upload session for (bucket_name, key)."""
        clean_key = validate_object_key(key)
        clean_encryption = validate_encryption_metadata(encryption)
        bucket = self._require_bucket_owned(bucket_name, caller_id)
        resolved_content_type = content_type.strip() or "application/octet-stream"
        now = datetime.now(tz=UTC)
        return self._multipart_repo.create_upload(
            upload_id=uuid.uuid4().hex,
            bucket_id=bucket.id,
            key=clean_key,
            owner_id=caller_id,
            content_type=resolved_content_type,
            timestamp=now,
            encryption=clean_encryption,
        )

    def list_uploads(self, *, bucket_name: str, caller_id: int) -> list[MultipartUpload]:
        """List all active multipart uploads inside an owned bucket."""
        bucket = self._require_bucket_owned(bucket_name, caller_id)
        return self._multipart_repo.list_by_bucket(bucket.id)

    def get_upload(
        self,
        *,
        bucket_name: str,
        upload_id: str,
        caller_id: int,
    ) -> MultipartUpload:
        """Return metadata and uploaded parts for an active multipart upload."""
        _, upload = self._require_upload_for_caller(bucket_name, upload_id, caller_id)
        return upload

    async def upload_part(
        self,
        *,
        bucket_name: str,
        upload_id: str,
        part_number: int,
        caller_id: int,
        caller_available_bytes: int,
        chunks: AsyncIterator[bytes],
        declared_size: int | None = None,
    ) -> MultipartPart:
        """Stream a single multipart chunk sequence into disk segment storage."""
        valid_part_number = validate_part_number(part_number)
        _, upload = self._require_upload_for_caller(bucket_name, upload_id, caller_id)

        if declared_size is not None:
            if declared_size < 0:
                raise ValidationError("Content-Length must not be negative.")
            if declared_size > self._max_part_size_bytes:
                raise PayloadTooLargeError(
                    f"Part exceeds maximum allowed size of {self._max_part_size_bytes} bytes.",
                    details={"max_bytes": self._max_part_size_bytes},
                )
            if declared_size > caller_available_bytes:
                raise QuotaExceededError(
                    "Storage quota exceeded for multipart part.",
                    details={"requested_bytes": declared_size},
                )

        session = self._segment_storage.begin_write()
        total_written = 0
        try:
            async for chunk in chunks:
                if not chunk:
                    continue
                total_written += len(chunk)
                if total_written > self._max_part_size_bytes:
                    raise PayloadTooLargeError(
                        f"Part exceeds maximum allowed size of {self._max_part_size_bytes} bytes.",
                        details={"max_bytes": self._max_part_size_bytes},
                    )
                session.write_chunk(chunk)
            receipt = session.commit()
        except Exception:
            session.abort()
            raise

        part = MultipartPart(
            part_number=valid_part_number,
            size_bytes=receipt.length,
            sha256=receipt.sha256,
            segment_id=receipt.segment_id,
            offset=receipt.offset,
            length=receipt.length,
            uploaded_at=datetime.now(tz=UTC),
        )
        self._multipart_repo.upsert_part(
            upload_id=upload.upload_id,
            part=part,
            timestamp=part.uploaded_at,
        )
        return part

    def complete_upload(
        self,
        *,
        bucket_name: str,
        upload_id: str,
        caller_id: int,
        parts: Sequence[CompletedPartSpec],
    ) -> ObjectMetadata:
        """Validate part ETags & order and commit the assembled object atomically."""
        _, upload = self._require_upload_for_caller(bucket_name, upload_id, caller_id)
        selected_parts = upload.resolve_completion_parts(parts)
        total_bytes = sum(part.size_bytes for part in selected_parts)
        if total_bytes > self._max_multipart_size_bytes:
            raise PayloadTooLargeError(
                f"Assembled object exceeds maximum size of {self._max_multipart_size_bytes} bytes.",
                details={"max_bytes": self._max_multipart_size_bytes},
            )

        composite_etag = compute_multipart_etag([part.sha256 for part in selected_parts])
        return self._multipart_repo.complete_upload(
            upload_id=upload.upload_id,
            selected_parts=selected_parts,
            composite_etag=composite_etag,
            timestamp=datetime.now(tz=UTC),
        )

    def abort_upload(
        self,
        *,
        bucket_name: str,
        upload_id: str,
        caller_id: int,
    ) -> MultipartUpload:
        """Abort an active multipart upload and remove its metadata session."""
        _, upload = self._require_upload_for_caller(bucket_name, upload_id, caller_id)
        return self._multipart_repo.delete_upload(upload.upload_id)
