"""Application-layer bucket lifecycle, ownership, and namespace services."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Protocol

from objectkloud.core.exceptions import AuthorizationError, ConflictError, NotFoundError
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

    def list_public(self) -> list[Bucket]:
        """Return all buckets with public_read visibility."""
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

    def update_visibility(self, bucket_id: int, visibility: BucketVisibility) -> Bucket:
        """Atomically update the access visibility of bucket_id."""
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

    def __init__(
        self,
        *,
        bucket_repo: BucketRepository,
        active_upload_counter: Callable[[int], int] | None = None,
    ) -> None:
        self._bucket_repo = bucket_repo
        self._active_upload_counter = active_upload_counter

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

    def list_public_buckets(self) -> list[Bucket]:
        """Return all buckets marked public_read across all users."""
        return self._bucket_repo.list_public()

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

    def update_visibility(
        self,
        *,
        name: str,
        caller_id: int,
        visibility: BucketVisibility,
    ) -> Bucket:
        """Toggle a bucket between private and public_read (owner only)."""
        clean_name = validate_bucket_name(name)
        bucket = self._bucket_repo.get_by_name(clean_name)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_name}' was not found.")

        if not bucket.is_owned_by(caller_id):
            raise AuthorizationError(f"You do not have permission to modify bucket '{clean_name}'.")

        return self._bucket_repo.update_visibility(bucket.id, visibility)

    def delete_bucket(self, *, name: str, caller_id: int) -> None:
        """Delete an empty bucket owned by caller_id."""
        clean_name = validate_bucket_name(name)
        bucket = self._bucket_repo.get_by_name(clean_name)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_name}' was not found.")

        if not bucket.is_owned_by(caller_id):
            raise AuthorizationError(f"You do not have permission to delete bucket '{clean_name}'.")

        bucket.ensure_deletable()
        if self._active_upload_counter is not None:
            active_uploads = self._active_upload_counter(bucket.id)
            if active_uploads > 0:
                raise ConflictError(
                    f"Bucket '{clean_name}' has {active_uploads} active multipart upload(s). "
                    "Abort them before deleting the bucket.",
                    details={"bucket": clean_name, "active_uploads": active_uploads},
                )
        self._bucket_repo.delete_bucket(bucket.id)
