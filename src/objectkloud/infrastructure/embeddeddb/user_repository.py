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

    def create_user(
        self,
        *,
        username: str,
        password_hash: str,
        quota_bytes: int,
        created_at: datetime,
    ) -> User:
        """Atomically allocate user ID, index username, and store user record."""
        with self._db_manager.transaction():
            user_id, created = self._index.get_or_create_id(USER_NAMESPACE, username)
            if not created:
                raise ConflictError(f"Username '{username}' is already registered.")

            user = User(
                id=user_id,
                username=username,
                password_hash=password_hash,
                quota_bytes=quota_bytes,
                used_bytes=0,
                created_at=created_at,
                is_active=True,
            )
            users_tree = self._db_manager.get_or_create_tree(self._tree_name)
            users_tree.put(user.id, _serialize_user(user))
            return user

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
