"""S3-style multipart upload initiation, part streaming, completion, and abort endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Request, Response, status
from pydantic import BaseModel, Field

from objectkloud.api.dependencies import (
    CurrentUserDep,
    MultipartServiceDep,
    parse_content_length,
)
from objectkloud.api.v1.endpoints.objects import ObjectMetadataResponse
from objectkloud.domain.multipart import CompletedPartSpec, MultipartPart, MultipartUpload
from objectkloud.domain.objects import validate_encryption_metadata

router = APIRouter(prefix="/buckets/{bucket_name}/uploads", tags=["Multipart Uploads"])


class InitiateUploadRequest(BaseModel):
    """Payload to start a new multipart upload session for an object key."""

    key: str = Field(..., min_length=1)
    content_type: str = Field(default="application/octet-stream")
    encryption: dict[str, Any] | None = None


class MultipartPartResponse(BaseModel):
    """Public metadata for an uploaded multipart part."""

    part_number: int
    size_bytes: int
    etag: str
    segment_id: int
    offset: int
    length: int
    uploaded_at: datetime

    @classmethod
    def from_domain(cls, part: MultipartPart) -> MultipartPartResponse:
        """Convert domain MultipartPart into an API response schema."""
        return cls(
            part_number=part.part_number,
            size_bytes=part.size_bytes,
            etag=part.sha256,
            segment_id=part.segment_id,
            offset=part.offset,
            length=part.length,
            uploaded_at=part.uploaded_at,
        )


class MultipartUploadResponse(BaseModel):
    """Public representation of an active multipart upload session."""

    upload_id: str
    bucket_id: int
    key: str
    owner_id: int
    content_type: str
    part_count: int
    total_bytes: int
    parts: list[MultipartPartResponse]
    encryption: dict[str, str] | None = None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_domain(cls, upload: MultipartUpload) -> MultipartUploadResponse:
        """Convert domain MultipartUpload into an API response schema."""
        return cls(
            upload_id=upload.upload_id,
            bucket_id=upload.bucket_id,
            key=upload.key,
            owner_id=upload.owner_id,
            content_type=upload.content_type,
            part_count=len(upload.parts),
            total_bytes=upload.total_bytes,
            parts=[MultipartPartResponse.from_domain(part) for part in upload.parts],
            encryption=upload.encryption,
            created_at=upload.created_at,
            updated_at=upload.updated_at,
        )


class MultipartUploadListResponse(BaseModel):
    """List of active multipart uploads inside a bucket."""

    uploads: list[MultipartUploadResponse]
    count: int


class CompletePartItem(BaseModel):
    """Single part number and ETag pair submitted to complete an upload."""

    part_number: int = Field(..., ge=1, le=10000)
    etag: str = Field(..., min_length=1)


class CompleteUploadRequest(BaseModel):
    """Ordered list of uploaded parts to assemble into a final object."""

    parts: list[CompletePartItem] = Field(..., min_length=1)


@router.post(
    "",
    response_model=MultipartUploadResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Initiate Multipart Upload",
    description="Create a resumable multipart upload session for an object key.",
)
async def initiate_multipart_upload(
    bucket_name: str,
    payload: InitiateUploadRequest,
    current_user: CurrentUserDep,
    multipart_service: MultipartServiceDep,
) -> MultipartUploadResponse:
    """Start a new multipart upload session."""
    upload = multipart_service.initiate_upload(
        bucket_name=bucket_name,
        key=payload.key,
        caller_id=current_user.id,
        content_type=payload.content_type,
        encryption=validate_encryption_metadata(payload.encryption),
    )
    return MultipartUploadResponse.from_domain(upload)


@router.get(
    "",
    response_model=MultipartUploadListResponse,
    summary="List Multipart Uploads",
    description="List active in-progress multipart uploads in an owned bucket.",
)
async def list_multipart_uploads(
    bucket_name: str,
    current_user: CurrentUserDep,
    multipart_service: MultipartServiceDep,
) -> MultipartUploadListResponse:
    """Return active multipart upload sessions for bucket_name."""
    uploads = multipart_service.list_uploads(
        bucket_name=bucket_name,
        caller_id=current_user.id,
    )
    items = [MultipartUploadResponse.from_domain(upload) for upload in uploads]
    return MultipartUploadListResponse(uploads=items, count=len(items))


@router.get(
    "/{upload_id}",
    response_model=MultipartUploadResponse,
    summary="Get Multipart Upload",
    description="Retrieve status and uploaded parts for an active multipart upload.",
)
async def get_multipart_upload(
    bucket_name: str,
    upload_id: str,
    current_user: CurrentUserDep,
    multipart_service: MultipartServiceDep,
) -> MultipartUploadResponse:
    """Fetch upload session details and currently uploaded parts."""
    upload = multipart_service.get_upload(
        bucket_name=bucket_name,
        upload_id=upload_id,
        caller_id=current_user.id,
    )
    return MultipartUploadResponse.from_domain(upload)


@router.put(
    "/{upload_id}/parts/{part_number}",
    response_model=MultipartPartResponse,
    summary="Upload Multipart Part",
    description="Stream one numbered part payload into disk segment storage.",
)
async def upload_multipart_part(
    bucket_name: str,
    upload_id: str,
    part_number: int,
    request: Request,
    response: Response,
    current_user: CurrentUserDep,
    multipart_service: MultipartServiceDep,
) -> MultipartPartResponse:
    """Stream part bytes to disk and record its ETag on the upload session."""
    declared_size = parse_content_length(request.headers.get("content-length"))
    part = await multipart_service.upload_part(
        bucket_name=bucket_name,
        upload_id=upload_id,
        part_number=part_number,
        caller_id=current_user.id,
        caller_available_bytes=current_user.available_bytes,
        chunks=request.stream(),
        declared_size=declared_size,
    )
    response.headers["ETag"] = f'"{part.sha256}"'
    return MultipartPartResponse.from_domain(part)


@router.post(
    "/{upload_id}/complete",
    response_model=ObjectMetadataResponse,
    summary="Complete Multipart Upload",
    description="Validate parts and ETags and atomically commit the assembled object.",
)
async def complete_multipart_upload(
    bucket_name: str,
    upload_id: str,
    payload: CompleteUploadRequest,
    response: Response,
    current_user: CurrentUserDep,
    multipart_service: MultipartServiceDep,
) -> ObjectMetadataResponse:
    """Finalize a multipart upload into a committed ObjectMetadata record."""
    specs = [
        CompletedPartSpec(part_number=item.part_number, etag=item.etag) for item in payload.parts
    ]
    metadata = multipart_service.complete_upload(
        bucket_name=bucket_name,
        upload_id=upload_id,
        caller_id=current_user.id,
        parts=specs,
    )
    response.headers["ETag"] = f'"{metadata.sha256}"'
    return ObjectMetadataResponse.from_domain(metadata)


@router.delete(
    "/{upload_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Abort Multipart Upload",
    description="Abort an active multipart upload session and release its metadata entry.",
)
async def abort_multipart_upload(
    bucket_name: str,
    upload_id: str,
    current_user: CurrentUserDep,
    multipart_service: MultipartServiceDep,
) -> Response:
    """Cancel an active multipart upload session."""
    multipart_service.abort_upload(
        bucket_name=bucket_name,
        upload_id=upload_id,
        caller_id=current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
