"""Application-layer service for expiring, optionally password-protected share links."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from typing import Protocol

from objectkloud.application.auth import PasswordHasher
from objectkloud.application.buckets import BucketRepository
from objectkloud.application.objects import DownloadStream, ObjectService
from objectkloud.core.exceptions import (
    AuthenticationError,
    AuthorizationError,
    NotFoundError,
    ValidationError,
)
from objectkloud.domain.buckets import validate_bucket_name
from objectkloud.domain.objects import ShareLink, validate_object_key


class ShareRepository(Protocol):
    """Port for persisting object share links."""

    def get_by_share_id(self, share_id: str) -> ShareLink | None:
        """Return ShareLink by token or None."""
        ...

    def create_share(
        self,
        *,
        share_id: str,
        bucket_id: int,
        bucket_name: str,
        object_key: str,
        owner_id: int,
        created_at: datetime,
        expires_at: datetime | None,
        password_hash: str | None,
    ) -> ShareLink:
        """Persist a new ShareLink."""
        ...

    def list_by_owner(self, owner_id: int) -> list[ShareLink]:
        """List ShareLinks created by owner_id."""
        ...

    def delete_share(self, share_id: str) -> None:
        """Delete a ShareLink."""
        ...

    def increment_downloads(self, share_id: str) -> ShareLink:
        """Increment download_count on a ShareLink."""
        ...

    def delete_all_for_user(self, owner_id: int) -> int:
        """Permanently delete all share links owned by owner_id."""
        ...


class ShareService:
    """Manages zero-knowledge-safe share links (ciphertext-only streaming downloads)."""

    def __init__(
        self,
        *,
        share_repo: ShareRepository,
        bucket_repo: BucketRepository,
        object_service: ObjectService,
        password_hasher: PasswordHasher,
    ) -> None:
        self._share_repo = share_repo
        self._bucket_repo = bucket_repo
        self._object_service = object_service
        self._password_hasher = password_hasher

    def create_share(
        self,
        *,
        bucket_name: str,
        object_key: str,
        caller_id: int,
        expires_in_hours: int | None = None,
        password: str | None = None,
    ) -> ShareLink:
        """Create a share link for an object owned by caller_id."""
        clean_bucket = validate_bucket_name(bucket_name)
        clean_key = validate_object_key(object_key)
        bucket = self._bucket_repo.get_by_name(clean_bucket)
        if bucket is None:
            raise NotFoundError(f"Bucket '{clean_bucket}' was not found.")
        if not bucket.is_owned_by(caller_id):
            raise AuthorizationError("You can only share objects from your own buckets.")

        # Verify object exists and caller owns it.
        self._object_service.head_object(
            bucket_name=clean_bucket,
            key=clean_key,
            caller_id=caller_id,
        )

        now = datetime.now(tz=UTC)
        expires_at: datetime | None = None
        if expires_in_hours is not None:
            if expires_in_hours < 1 or expires_in_hours > 24 * 365:
                raise ValidationError("expires_in_hours must be between 1 and 8760.")
            expires_at = now + timedelta(hours=expires_in_hours)

        pw_hash: str | None = None
        if password and password.strip():
            pw_hash = self._password_hasher.hash_password(password.strip())

        return self._share_repo.create_share(
            share_id=secrets.token_urlsafe(18),
            bucket_id=bucket.id,
            bucket_name=bucket.name,
            object_key=clean_key,
            owner_id=caller_id,
            created_at=now,
            expires_at=expires_at,
            password_hash=pw_hash,
        )

    def list_shares(self, *, owner_id: int) -> list[ShareLink]:
        """Return active share links owned by owner_id, pruning links to deleted objects."""
        active: list[ShareLink] = []
        now = datetime.now(tz=UTC)
        for link in self._share_repo.list_by_owner(owner_id):
            if link.is_expired(now):
                continue
            try:
                self._object_service.head_object(
                    bucket_name=link.bucket_name,
                    key=link.object_key,
                    caller_id=link.owner_id,
                )
            except NotFoundError:
                self._share_repo.delete_share(link.share_id)
                continue
            active.append(link)
        return active

    def revoke_share(self, *, share_id: str, caller_id: int) -> None:
        """Revoke a share link owned by caller_id."""
        link = self._share_repo.get_by_share_id(share_id)
        if link is None:
            raise NotFoundError("Share link was not found.")
        if link.owner_id != caller_id:
            raise AuthorizationError("You do not have permission to revoke this share link.")
        self._share_repo.delete_share(share_id)

    def get_public_share(self, *, share_id: str) -> ShareLink:
        """Fetch non-secret metadata for a valid, non-expired share link whose object exists."""
        link = self._share_repo.get_by_share_id(share_id)
        if link is None:
            raise NotFoundError("Share link was not found.")
        if link.is_expired(datetime.now(tz=UTC)):
            raise NotFoundError("This share link has expired.")
        try:
            self._object_service.head_object(
                bucket_name=link.bucket_name,
                key=link.object_key,
                caller_id=link.owner_id,
            )
        except NotFoundError as exc:
            self._share_repo.delete_share(link.share_id)
            raise NotFoundError("The shared object no longer exists.") from exc
        return link

    def download_shared_object(
        self,
        *,
        share_id: str,
        password: str | None = None,
        range_header: str | None = None,
    ) -> tuple[ShareLink, DownloadStream]:
        """Validate expiry/password and stream raw ciphertext bytes for the shared object."""
        link = self.get_public_share(share_id=share_id)
        if link.password_hash is not None and (
            not password
            or not self._password_hasher.verify_password(
                password.strip(),
                link.password_hash,
            )
        ):
            raise AuthenticationError("Invalid or missing share link password.")

        stream = self._object_service.download_object(
            bucket_name=link.bucket_name,
            key=link.object_key,
            caller_id=link.owner_id,
            range_header=range_header,
        )
        updated_link = self._share_repo.increment_downloads(link.share_id)
        return updated_link, stream
