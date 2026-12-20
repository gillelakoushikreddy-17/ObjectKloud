"""Streaming object upload, download, range, listing, and deletion endpoints."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from objectkloud.api.dependencies import CurrentUserDep, ObjectServiceDep
from objectkloud.core.exceptions import ValidationError
from objectkloud.domain.objects import ObjectMetadata

router = APIRouter(prefix="/buckets/{bucket_name}/objects", tags=["Objects"])


class ObjectMetadataResponse(BaseModel):
    """Public metadata summary for a stored object."""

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

    @classmethod
    def from_domain(cls, obj: ObjectMetadata) -> ObjectMetadataResponse:
        """Convert domain ObjectMetadata into an HTTP JSON response model."""
        return cls(
            id=obj.id,
            bucket_id=obj.bucket_id,
            key=obj.key,
            owner_id=obj.owner_id,
            size_bytes=obj.size_bytes,
            sha256=obj.sha256,
            content_type=obj.content_type,
            segment_id=obj.segment_id,
            offset=obj.offset,
            length=obj.length,
            created_at=obj.created_at,
            updated_at=obj.updated_at,
        )


class ObjectListResponse(BaseModel):
    """Paginated list of objects within a bucket."""

    objects: list[ObjectMetadataResponse]
    count: int
    total: int


def _parse_content_length(raw_value: str | None) -> int | None:
    if raw_value is None:
        return None
    try:
        return int(raw_value)
    except ValueError as exc:
        raise ValidationError("Invalid Content-Length header.") from exc


@router.get(
    "",
    response_model=ObjectListResponse,
    summary="List Objects",
    description="List objects stored inside a bucket with optional prefix and pagination.",
)
async def list_objects(
    bucket_name: str,
    current_user: CurrentUserDep,
    object_service: ObjectServiceDep,
    prefix: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
) -> ObjectListResponse:
    """List objects inside a bucket readable by the caller."""
    items, total = object_service.list_objects(
        bucket_name=bucket_name,
        caller_id=current_user.id,
        prefix=prefix,
        limit=limit,
        offset=offset,
    )
    return ObjectListResponse(
        objects=[ObjectMetadataResponse.from_domain(item) for item in items],
        count=len(items),
        total=total,
    )


@router.put(
    "/{object_key:path}",
    response_model=ObjectMetadataResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload Object",
    description="Stream raw or client-encrypted bytes directly into segment storage.",
)
async def upload_object(
    bucket_name: str,
    object_key: str,
    request: Request,
    current_user: CurrentUserDep,
    object_service: ObjectServiceDep,
) -> ObjectMetadataResponse:
    """Stream incoming request body chunks into segment storage and commit metadata."""
    declared_size = _parse_content_length(request.headers.get("content-length"))
    content_type = request.headers.get("content-type", "application/octet-stream")

    metadata = await object_service.upload_object(
        bucket_name=bucket_name,
        key=object_key,
        caller_id=current_user.id,
        caller_available_bytes=current_user.available_bytes,
        content_type=content_type,
        chunks=request.stream(),
        declared_size=declared_size,
    )
    return ObjectMetadataResponse.from_domain(metadata)


@router.head(
    "/{object_key:path}",
    summary="Head Object",
    description="Retrieve object metadata headers without downloading payload bytes.",
)
async def head_object(
    bucket_name: str,
    object_key: str,
    current_user: CurrentUserDep,
    object_service: ObjectServiceDep,
) -> Response:
    """Return metadata headers for an object without streaming its body."""
    metadata = object_service.head_object(
        bucket_name=bucket_name,
        key=object_key,
        caller_id=current_user.id,
    )
    return Response(
        status_code=status.HTTP_200_OK,
        headers={
            "Content-Length": str(metadata.size_bytes),
            "Content-Type": metadata.content_type,
            "ETag": f'"{metadata.sha256}"',
            "Accept-Ranges": "bytes",
            "X-ObjectKloud-Object-Id": str(metadata.id),
        },
    )


@router.get(
    "/{object_key:path}",
    summary="Download Object",
    description="Stream object payload bytes with optional HTTP Range (206 Partial Content).",
)
async def download_object(
    bucket_name: str,
    object_key: str,
    request: Request,
    current_user: CurrentUserDep,
    object_service: ObjectServiceDep,
) -> StreamingResponse:
    """Stream full object content (200) or requested byte slice (206)."""
    stream = object_service.download_object(
        bucket_name=bucket_name,
        key=object_key,
        caller_id=current_user.id,
        range_header=request.headers.get("range"),
    )
    headers: dict[str, str] = {
        "Content-Length": str(stream.content_length),
        "ETag": f'"{stream.metadata.sha256}"',
        "Accept-Ranges": "bytes",
        "X-ObjectKloud-Object-Id": str(stream.metadata.id),
    }
    if stream.status_code == status.HTTP_206_PARTIAL_CONTENT:
        headers["Content-Range"] = (
            f"bytes {stream.start_offset}-{stream.end_offset}/{stream.metadata.size_bytes}"
        )

    return StreamingResponse(
        stream.chunks,
        status_code=stream.status_code,
        media_type=stream.metadata.content_type,
        headers=headers,
    )


@router.delete(
    "/{object_key:path}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete Object",
    description="Delete an object owned by the caller and release bucket/user quota.",
)
async def delete_object(
    bucket_name: str,
    object_key: str,
    current_user: CurrentUserDep,
    object_service: ObjectServiceDep,
) -> Response:
    """Delete object metadata and release storage quota."""
    object_service.delete_object(
        bucket_name=bucket_name,
        key=object_key,
        caller_id=current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
