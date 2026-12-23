"""Expiring, optionally password-protected share link endpoints for API v1."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from objectkloud.api.dependencies import (
    CurrentUserDep,
    RateLimiterDep,
    SettingsDep,
    ShareServiceDep,
    resolve_client_ip,
)
from objectkloud.api.v1.endpoints.objects import _build_object_headers
from objectkloud.domain.objects import ShareLink

router = APIRouter(tags=["Sharing"])


class CreateShareRequest(BaseModel):
    """Payload to create a zero-knowledge-safe share link for an object."""

    object_key: str = Field(..., min_length=1)
    expires_in_hours: int | None = Field(default=None, ge=1, le=8760)
    password: str | None = Field(default=None, min_length=4, max_length=128)


class ShareResponse(BaseModel):
    """Public metadata for an owned share link (never exposes password hash)."""

    share_id: str
    bucket_name: str
    object_key: str
    password_protected: bool
    expires_at: datetime | None
    download_count: int
    created_at: datetime

    @classmethod
    def from_domain(cls, link: ShareLink) -> ShareResponse:
        """Convert domain ShareLink into API response schema."""
        return cls(
            share_id=link.share_id,
            bucket_name=link.bucket_name,
            object_key=link.object_key,
            password_protected=link.is_password_protected,
            expires_at=link.expires_at,
            download_count=link.download_count,
            created_at=link.created_at,
        )


class ShareListResponse(BaseModel):
    """List of active share links owned by the caller."""

    shares: list[ShareResponse]
    count: int


class PublicShareInfoResponse(BaseModel):
    """Non-secret public metadata returned before downloading a shared link."""

    share_id: str
    object_name: str
    password_protected: bool
    expires_at: datetime | None
    download_count: int


@router.post(
    "/buckets/{bucket_name}/shares",
    response_model=ShareResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Share Link",
    description="Create an expiring, optionally password-protected ciphertext share link.",
)
async def create_share_link(
    bucket_name: str,
    payload: CreateShareRequest,
    current_user: CurrentUserDep,
    share_service: ShareServiceDep,
) -> ShareResponse:
    """Create a share link for an owned object."""
    link = share_service.create_share(
        bucket_name=bucket_name,
        object_key=payload.object_key,
        caller_id=current_user.id,
        expires_in_hours=payload.expires_in_hours,
        password=payload.password,
    )
    return ShareResponse.from_domain(link)


@router.get(
    "/shares",
    response_model=ShareListResponse,
    summary="List My Share Links",
    description="List all active share links created by the authenticated user.",
)
async def list_my_shares(
    current_user: CurrentUserDep,
    share_service: ShareServiceDep,
) -> ShareListResponse:
    """Return owned share links."""
    links = share_service.list_shares(owner_id=current_user.id)
    items = [ShareResponse.from_domain(link) for link in links]
    return ShareListResponse(shares=items, count=len(items))


@router.delete(
    "/shares/{share_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke Share Link",
    description="Immediately revoke a share link owned by the caller.",
)
async def revoke_share_link(
    share_id: str,
    current_user: CurrentUserDep,
    share_service: ShareServiceDep,
) -> Response:
    """Delete an owned share link."""
    share_service.revoke_share(share_id=share_id, caller_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/public/shares/{share_id}",
    response_model=PublicShareInfoResponse,
    summary="Get Public Share Metadata",
    description="Inspect whether a share link is valid, expiring, or password-protected.",
)
async def get_public_share_info(
    share_id: str,
    share_service: ShareServiceDep,
) -> PublicShareInfoResponse:
    """Return non-secret share info for a valid non-expired link."""
    link = share_service.get_public_share(share_id=share_id)
    return PublicShareInfoResponse(
        share_id=link.share_id,
        object_name=link.object_key.rsplit("/", 1)[-1],
        password_protected=link.is_password_protected,
        expires_at=link.expires_at,
        download_count=link.download_count,
    )


@router.get(
    "/public/shares/{share_id}/download",
    summary="Download Shared Object",
    description="Stream ciphertext bytes for a valid, non-expired share link.",
)
async def download_public_share(
    share_id: str,
    request: Request,
    share_service: ShareServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
    password: str | None = Query(default=None),
) -> StreamingResponse:
    """Verify share link expiry/password and stream raw ciphertext bytes."""
    rate_limiter.check(
        scope="public_share_download",
        key=f"{share_id}:{resolve_client_ip(request, settings)}",
        max_requests=30,
        window_seconds=300,
    )
    provided_pw = request.headers.get("x-share-password") or password
    _, stream = share_service.download_shared_object(
        share_id=share_id,
        password=provided_pw,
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
