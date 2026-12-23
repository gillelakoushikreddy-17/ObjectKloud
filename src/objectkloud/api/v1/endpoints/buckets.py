"""Bucket lifecycle and namespace endpoints for API v1."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Response, status
from pydantic import BaseModel, Field

from objectkloud.api.dependencies import BucketServiceDep, CurrentUserDep
from objectkloud.domain.buckets import Bucket, BucketVisibility

router = APIRouter(prefix="/buckets", tags=["Buckets"])


class CreateBucketRequest(BaseModel):
    """Payload to create a new globally named storage bucket."""

    name: str = Field(..., min_length=3, max_length=63)
    visibility: BucketVisibility = BucketVisibility.PRIVATE


class UpdateBucketRequest(BaseModel):
    """Payload to update mutable settings for an existing bucket."""

    visibility: BucketVisibility


class BucketResponse(BaseModel):
    """Public metadata representation of a storage bucket."""

    id: int
    name: str
    owner_id: int
    visibility: BucketVisibility
    object_count: int
    total_bytes: int
    created_at: datetime

    @classmethod
    def from_domain(cls, bucket: Bucket) -> BucketResponse:
        """Convert a domain Bucket entity into an API response schema."""
        return cls(
            id=bucket.id,
            name=bucket.name,
            owner_id=bucket.owner_id,
            visibility=bucket.visibility,
            object_count=bucket.object_count,
            total_bytes=bucket.total_bytes,
            created_at=bucket.created_at,
        )


class BucketListResponse(BaseModel):
    """List of buckets owned by the authenticated caller."""

    buckets: list[BucketResponse]
    count: int


@router.post(
    "",
    response_model=BucketResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Bucket",
    description="Create a globally unique bucket owned by the authenticated user.",
)
async def create_bucket(
    payload: CreateBucketRequest,
    current_user: CurrentUserDep,
    bucket_service: BucketServiceDep,
) -> BucketResponse:
    """Create a new storage bucket."""
    bucket = bucket_service.create_bucket(
        name=payload.name,
        owner_id=current_user.id,
        visibility=payload.visibility,
    )
    return BucketResponse.from_domain(bucket)


@router.get(
    "",
    response_model=BucketListResponse,
    summary="List Buckets",
    description="List all buckets owned by the authenticated user.",
)
async def list_buckets(
    current_user: CurrentUserDep,
    bucket_service: BucketServiceDep,
) -> BucketListResponse:
    """Return all buckets belonging to the authenticated caller."""
    buckets = bucket_service.list_user_buckets(owner_id=current_user.id)
    items = [BucketResponse.from_domain(bucket) for bucket in buckets]
    return BucketListResponse(buckets=items, count=len(items))


@router.get(
    "/public",
    response_model=BucketListResponse,
    summary="List Public Buckets",
    description="List all public_read buckets readable across users.",
)
async def list_public_buckets(
    _current_user: CurrentUserDep,
    bucket_service: BucketServiceDep,
) -> BucketListResponse:
    """Return all buckets marked public_read."""
    buckets = bucket_service.list_public_buckets()
    items = [BucketResponse.from_domain(bucket) for bucket in buckets]
    return BucketListResponse(buckets=items, count=len(items))


@router.get(
    "/{bucket_name}",
    response_model=BucketResponse,
    summary="Get Bucket Metadata",
    description="Retrieve metadata for a bucket if owned by the caller or public-read.",
)
async def get_bucket(
    bucket_name: str,
    current_user: CurrentUserDep,
    bucket_service: BucketServiceDep,
) -> BucketResponse:
    """Fetch metadata for a single bucket."""
    bucket = bucket_service.get_bucket(name=bucket_name, caller_id=current_user.id)
    return BucketResponse.from_domain(bucket)


@router.patch(
    "/{bucket_name}",
    response_model=BucketResponse,
    summary="Update Bucket Visibility",
    description="Switch an owned bucket between private and public_read visibility.",
)
async def update_bucket_visibility(
    bucket_name: str,
    payload: UpdateBucketRequest,
    current_user: CurrentUserDep,
    bucket_service: BucketServiceDep,
) -> BucketResponse:
    """Update visibility for a bucket owned by the caller."""
    bucket = bucket_service.update_visibility(
        name=bucket_name,
        caller_id=current_user.id,
        visibility=payload.visibility,
    )
    return BucketResponse.from_domain(bucket)


@router.delete(
    "/{bucket_name}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete Bucket",
    description="Delete an empty bucket owned by the authenticated user.",
)
async def delete_bucket(
    bucket_name: str,
    current_user: CurrentUserDep,
    bucket_service: BucketServiceDep,
) -> Response:
    """Delete an empty bucket owned by the caller."""
    bucket_service.delete_bucket(name=bucket_name, caller_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
