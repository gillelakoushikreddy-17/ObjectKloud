"""Streaming object upload, download, range, listing, and deletion endpoints."""

from __future__ import annotations

import json
import re
from datetime import datetime

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from objectkloud.api.dependencies import (
    CurrentUserDep,
    ObjectServiceDep,
    parse_content_length,
    parse_encryption_header,
)
from objectkloud.domain.objects import ObjectMetadata

router = APIRouter(prefix="/buckets/{bucket_name}/objects", tags=["Objects"])

_SAFE_CONTENT_TYPE_RE = re.compile(
    r"^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$"
)


def _sanitize_content_type(raw_value: str | None) -> str:
    if not raw_value:
        return "application/octet-stream"
    media_type = raw_value.split(";", 1)[0].strip().lower()
    if _SAFE_CONTENT_TYPE_RE.fullmatch(media_type):
        return media_type
    return "application/octet-stream"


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
    part_count: int = 0
    encryption: dict[str, str] | None = None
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
            part_count=obj.part_count,
            encryption=obj.encryption,
            created_at=obj.created_at,
            updated_at=obj.updated_at,
        )


class ObjectListResponse(BaseModel):
    """Paginated list of objects within a bucket."""

    objects: list[ObjectMetadataResponse]
    count: int
    total: int


def _build_object_headers(metadata: ObjectMetadata, *, content_length: int) -> dict[str, str]:
    headers: dict[str, str] = {
        "Content-Length": str(content_length),
        "ETag": f'"{metadata.sha256}"',
        "Accept-Ranges": "bytes",
        "X-ObjectKloud-Object-Id": str(metadata.id),
    }
    if metadata.encryption is not None:
        headers["X-ObjectKloud-Encryption"] = json.dumps(
            metadata.encryption,
            separators=(",", ":"),
            sort_keys=True,
        )
    return headers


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
    declared_size = parse_content_length(request.headers.get("content-length"))
    content_type = _sanitize_content_type(request.headers.get("content-type"))
    encryption = parse_encryption_header(request.headers.get("x-objectkloud-encryption"))

    metadata = await object_service.upload_object(
        bucket_name=bucket_name,
        key=object_key,
        caller_id=current_user.id,
        caller_available_bytes=current_user.available_bytes,
        content_type=content_type,
        chunks=request.stream(),
        declared_size=declared_size,
        encryption=encryption,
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
    headers = _build_object_headers(metadata, content_length=metadata.size_bytes)
    headers["Content-Type"] = metadata.content_type
    return Response(status_code=status.HTTP_200_OK, headers=headers)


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
    headers = _build_object_headers(stream.metadata, content_length=stream.content_length)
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
