"""EmbeddedDB-backed user account and quota repository."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from objectkloud.core.exceptions import ConflictError, NotFoundError
from objectkloud.domain.users import User
from objectkloud.infrastructure.embeddeddb.codec import decode_json, encode_json
from objectkloud.infrastructure.embeddeddb.index import EmbeddedDBIdentifierIndex
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager

USERS_TREE = "users"
USER_NAMESPACE = "users"
USER_EMAIL_NAMESPACE = "user_emails"


def _serialize_dt(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _deserialize_dt(raw: Any) -> datetime | None:
    if not raw:
        return None
    return datetime.fromisoformat(str(raw))


def _serialize_user(user: User) -> bytes:
    return encode_json(
        {
            "id": user.id,
            "username": user.username,
            "password_hash": user.password_hash,
            "quota_bytes": user.quota_bytes,
            "used_bytes": user.used_bytes,
            "created_at": user.created_at.isoformat(),
            "is_active": user.is_active,
            "email": user.email,
            "email_verified": user.email_verified,
            "verification_code_hash": user.verification_code_hash,
            "verification_expires_at": _serialize_dt(user.verification_expires_at),
            "verification_attempts": user.verification_attempts,
            "verification_sent_at": _serialize_dt(user.verification_sent_at),
            "token_version": user.token_version,
            "pending_email": user.pending_email,
            "pending_email_code_hash": user.pending_email_code_hash,
            "pending_email_expires_at": _serialize_dt(user.pending_email_expires_at),
            "pending_email_attempts": user.pending_email_attempts,
            "totp_secret": user.totp_secret,
            "totp_enabled": user.totp_enabled,
        }
    )


def _deserialize_user(raw: bytes) -> User:
    data: dict[str, Any] = decode_json(raw)
    return User(
        id=int(data["id"]),
        username=str(data["username"]),
        password_hash=str(data["password_hash"]),
        quota_bytes=int(data["quota_bytes"]),
        used_bytes=int(data["used_bytes"]),
        created_at=datetime.fromisoformat(str(data["created_at"])),
        is_active=bool(data.get("is_active", True)),
        email=str(data.get("email", "")),
        email_verified=bool(data.get("email_verified", True)),
        verification_code_hash=(
            str(data["verification_code_hash"]) if data.get("verification_code_hash") else None
        ),
        verification_expires_at=_deserialize_dt(data.get("verification_expires_at")),
        verification_attempts=int(data.get("verification_attempts", 0)),
        verification_sent_at=_deserialize_dt(data.get("verification_sent_at")),
        token_version=int(data.get("token_version", 0)),
        pending_email=str(data["pending_email"]) if data.get("pending_email") else None,
        pending_email_code_hash=(
            str(data["pending_email_code_hash"]) if data.get("pending_email_code_hash") else None
        ),
        pending_email_expires_at=_deserialize_dt(data.get("pending_email_expires_at")),
        pending_email_attempts=int(data.get("pending_email_attempts", 0)),
        totp_secret=str(data["totp_secret"]) if data.get("totp_secret") else None,
        totp_enabled=bool(data.get("totp_enabled", False)),
    )


class EmbeddedDBUserRepository:
    """Stores user accounts in the 'users' B+ tree and enforces atomic quota updates."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        index: EmbeddedDBIdentifierIndex | None = None,
        tree_name: str = USERS_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._index = index or EmbeddedDBIdentifierIndex(db_manager)
        self._tree_name = tree_name

    def get_by_id(self, user_id: int) -> User | None:
        """Load a User by integer ID from the 'users' tree."""
        if not self._db_manager.has_tree(self._tree_name):
            return None
        tree = self._db_manager.db.open_tree(self._tree_name)
        raw = tree.get(user_id)
        if raw is None:
            return None
        return _deserialize_user(raw)

    def get_by_username(self, username: str) -> User | None:
        """Resolve username via '_string_to_id' and fetch the User record."""
        user_id = self._index.get_id(USER_NAMESPACE, username)
        if user_id is None:
            return None
        return self.get_by_id(user_id)

    def get_by_email(self, email: str) -> User | None:
        """Resolve normalized email via '_string_to_id' and fetch the User record."""
        normalized = email.strip().lower()
        if not normalized:
            return None
        user_id = self._index.get_id(USER_EMAIL_NAMESPACE, normalized)
        if user_id is None:
            return None
        return self.get_by_id(user_id)

    def create_user(
        self,
        *,
        username: str,
        password_hash: str,
        quota_bytes: int,
        created_at: datetime,
        email: str = "",
        email_verified: bool = True,
        verification_code_hash: str | None = None,
        verification_expires_at: datetime | None = None,
        verification_attempts: int = 0,
        verification_sent_at: datetime | None = None,
    ) -> User:
        """Atomically allocate user ID, enforce unique username & email, and store user."""
        normalized_email = email.strip().lower()
        with self._db_manager.transaction():
            user_id, created = self._index.get_or_create_id(USER_NAMESPACE, username)
            if not created:
                raise ConflictError(f"Username '{username}' is already registered.")

            if normalized_email:
                email_existing_id = self._index.get_id(USER_EMAIL_NAMESPACE, normalized_email)
                if email_existing_id is not None:
                    raise ConflictError(f"Email '{normalized_email}' is already registered.")
                self._index.bind_id(USER_EMAIL_NAMESPACE, normalized_email, user_id)

            user = User(
                id=user_id,
                username=username,
                password_hash=password_hash,
                quota_bytes=quota_bytes,
                used_bytes=0,
                created_at=created_at,
                is_active=True,
                email=normalized_email,
                email_verified=email_verified,
                verification_code_hash=verification_code_hash,
                verification_expires_at=verification_expires_at,
                verification_attempts=verification_attempts,
                verification_sent_at=verification_sent_at,
            )
            users_tree = self._db_manager.get_or_create_tree(self._tree_name)
            users_tree.put(user.id, _serialize_user(user))
            return user

    def update_user(self, user: User) -> User:
        """Persist updates to an existing User record inside a transaction."""
        with self._db_manager.transaction():
            existing = self.get_by_id(user.id)
            if existing is None:
                raise NotFoundError(f"User {user.id} not found.")
            users_tree = self._db_manager.get_or_create_tree(self._tree_name)
            users_tree.put(user.id, _serialize_user(user))
            return user

    def swap_user_email(self, *, user_id: int, new_email: str, updated_user: User) -> User:
        """Atomically release old email index, reserve new_email, and update user."""
        clean_new = new_email.strip().lower()
        with self._db_manager.transaction():
            existing = self.get_by_id(user_id)
            if existing is None:
                raise NotFoundError(f"User {user_id} not found.")
            owner_id = self._index.get_id(USER_EMAIL_NAMESPACE, clean_new)
            if owner_id is not None and owner_id != user_id:
                raise ConflictError(f"Email '{clean_new}' is already registered.")
            if existing.email and existing.email != clean_new:
                self._index.delete(USER_EMAIL_NAMESPACE, existing.email)
            if owner_id is None:
                self._index.bind_id(USER_EMAIL_NAMESPACE, clean_new, user_id)
            self._db_manager.get_or_create_tree(self._tree_name).put(
                user_id,
                _serialize_user(updated_user),
            )
            return updated_user

    def delete_user(self, user_id: int) -> None:
        """Atomically remove user record and release username/email index entries."""
        with self._db_manager.transaction():
            existing = self.get_by_id(user_id)
            if existing is None:
                raise NotFoundError(f"User {user_id} not found.")
            users_tree = self._db_manager.get_or_create_tree(self._tree_name)
            users_tree.delete(user_id)
            self._index.delete(USER_NAMESPACE, existing.username)
            if existing.email:
                self._index.delete(USER_EMAIL_NAMESPACE, existing.email)

    def adjust_used_bytes(self, user_id: int, delta_bytes: int) -> User:
        """Atomically check quota and update used_bytes inside a single transaction."""
        with self._db_manager.transaction():
            user = self.get_by_id(user_id)
            if user is None:
                raise NotFoundError(f"User {user_id} not found.")

            updated = user.with_adjusted_usage(delta_bytes)
            users_tree = self._db_manager.get_or_create_tree(self._tree_name)
            users_tree.put(updated.id, _serialize_user(updated))
            return updated
