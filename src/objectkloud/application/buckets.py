"""Application-layer bucket lifecycle, ownership, and namespace services."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Protocol

from objectkloud.core.exceptions import AuthorizationError, NotFoundError
from objectkloud.domain.buckets import Bucket, BucketVisibility, validate_bucket_name


class BucketRepository(Protocol):
    """Port for persisting storage buckets and owner secondary indexes."""

    def get_by_id(self, bucket_id: int) -> Bucket | None:
        """Return a Bucket by numeric ID, or None if not found."""
        ...

    def get_by_name(self, name: str) -> Bucket | None:
        """Return a Bucket by normalized name, or None if not found."""
        ...

    def list_by_owner(self, owner_id: int) -> list[Bucket]:
        """Return all buckets owned by owner_id."""
        ...

    def create_bucket(
        self,
        *,
        name: str,
        owner_id: int,
        visibility: BucketVisibility,
        created_at: datetime,
    ) -> Bucket:
        """Atomically create a globally unique bucket and index its owner."""
        ...

    def delete_bucket(self, bucket_id: int) -> None:
        """Atomically delete an empty bucket and clean up all index entries."""
        ...

    def adjust_stats(
        self,
        bucket_id: int,
        *,
        count_delta: int,
        bytes_delta: int,
    ) -> Bucket:
        """Atomically update object_count and total_bytes for bucket_id."""
        ...


class BucketService:
    """Coordinates bucket creation, listing, access checks, and safe deletion."""

    def __init__(self, *, bucket_repo: BucketRepository) -> None:
        self._bucket_repo = bucket_repo

    def create_bucket(
        self,
        *,
        name: str,
        owner_id: int,
        visibility: BucketVisibility = BucketVisibility.PRIVATE,
    ) -> Bucket:
        """Validate bucket name and create a globally unique bucket owned by owner_id."""
        clean_name = validate_bucket_name(name)
        return self._bucket_repo.create_bucket(
            name=clean_name,
            owner_id=owner_id,
            visibility=visibility,
            created_at=datetime.now(tz=UTC),
        )

    def list_user_buckets(self, *, owner_id: int) -> list[Bucket]:
        """Return all buckets owned by owner_id."""
        return self._bucket_repo.list_by_owner(owner_id)

    def get_bucket(self, *, name: str, caller_id: int) -> Bucket:
        """Fetch bucket metadata if the caller is the owner or the bucket is public-read."""
        clean_name = validate_bucket_name(name)
        bucket = self._bucket_repo.get_by_name(clean_name)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_name}' was not found.")

        if (
            not bucket.is_owned_by(caller_id)
            and bucket.visibility is not BucketVisibility.PUBLIC_READ
        ):
            raise AuthorizationError(f"You do not have permission to access bucket '{clean_name}'.")
        return bucket

    def delete_bucket(self, *, name: str, caller_id: int) -> None:
        """Delete an empty bucket owned by caller_id."""
        clean_name = validate_bucket_name(name)
        bucket = self._bucket_repo.get_by_name(clean_name)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_name}' was not found.")

        if not bucket.is_owned_by(caller_id):
            raise AuthorizationError(f"You do not have permission to delete bucket '{clean_name}'.")

        bucket.ensure_deletable()
        self._bucket_repo.delete_bucket(bucket.id)
