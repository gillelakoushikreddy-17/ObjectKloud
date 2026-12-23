"""EmbeddedDB-backed repository for expiring, password-protected share links."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from objectkloud.core.exceptions import NotFoundError, ObjectKloudError
from objectkloud.domain.objects import ShareLink
from objectkloud.infrastructure.embeddeddb.codec import decode_json, encode_json
from objectkloud.infrastructure.embeddeddb.index import EmbeddedDBIdentifierIndex
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager

SHARES_TREE = "shares"
OWNER_SHARES_TREE = "_owner_shares"
SHARE_NAMESPACE = "shares"


def _serialize_share(share: ShareLink) -> bytes:
    return encode_json(
        {
            "id": share.id,
            "share_id": share.share_id,
            "bucket_id": share.bucket_id,
            "bucket_name": share.bucket_name,
            "object_key": share.object_key,
            "owner_id": share.owner_id,
            "created_at": share.created_at.isoformat(),
            "expires_at": share.expires_at.isoformat() if share.expires_at else None,
            "password_hash": share.password_hash,
            "download_count": share.download_count,
        }
    )


def _deserialize_share(raw: bytes) -> ShareLink:
    data: dict[str, Any] = decode_json(raw)
    exp = data.get("expires_at")
    return ShareLink(
        id=int(data["id"]),
        share_id=str(data["share_id"]),
        bucket_id=int(data["bucket_id"]),
        bucket_name=str(data["bucket_name"]),
        object_key=str(data["object_key"]),
        owner_id=int(data["owner_id"]),
        created_at=datetime.fromisoformat(str(data["created_at"])),
        expires_at=datetime.fromisoformat(str(exp)) if exp else None,
        password_hash=str(data["password_hash"]) if data.get("password_hash") else None,
        download_count=int(data.get("download_count", 0)),
    )


class EmbeddedDBShareRepository:
    """Persists object share links in 'shares' tree indexed by '_owner_shares'."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        index: EmbeddedDBIdentifierIndex | None = None,
        tree_name: str = SHARES_TREE,
        owner_tree_name: str = OWNER_SHARES_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._index = index or EmbeddedDBIdentifierIndex(db_manager)
        self._tree_name = tree_name
        self._owner_tree_name = owner_tree_name

    def _read_owner_share_ids(self, owner_id: int) -> list[int]:
        if not self._db_manager.has_tree(self._owner_tree_name):
            return []
        raw = self._db_manager.db.open_tree(self._owner_tree_name).get(owner_id)
        if raw is None:
            return []
        decoded = decode_json(raw)
        if not isinstance(decoded, list):
            raise ObjectKloudError("Corrupt owner share index.", code="storage_corrupt")
        return [int(sid) for sid in decoded]

    def _write_owner_share_ids(self, owner_id: int, ids: list[int]) -> None:
        if not ids:
            if self._db_manager.has_tree(self._owner_tree_name):
                self._db_manager.db.open_tree(self._owner_tree_name).delete(owner_id)
            return
        self._db_manager.get_or_create_tree(self._owner_tree_name).put(
            owner_id,
            encode_json(ids),
        )

    def get_by_share_id(self, share_id: str) -> ShareLink | None:
        """Load a ShareLink by its public token share_id."""
        internal_id = self._index.get_id(SHARE_NAMESPACE, share_id)
        if internal_id is None or not self._db_manager.has_tree(self._tree_name):
            return None
        raw = self._db_manager.db.open_tree(self._tree_name).get(internal_id)
        return _deserialize_share(raw) if raw is not None else None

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
        """Atomically persist a new ShareLink and index its owner."""
        with self._db_manager.transaction():
            internal_id, _ = self._index.get_or_create_id(SHARE_NAMESPACE, share_id)
            link = ShareLink(
                id=internal_id,
                share_id=share_id,
                bucket_id=bucket_id,
                bucket_name=bucket_name,
                object_key=object_key,
                owner_id=owner_id,
                created_at=created_at,
                expires_at=expires_at,
                password_hash=password_hash,
                download_count=0,
            )
            self._db_manager.get_or_create_tree(self._tree_name).put(
                link.id,
                _serialize_share(link),
            )
            ids = self._read_owner_share_ids(owner_id)
            if link.id not in ids:
                ids.append(link.id)
                self._write_owner_share_ids(owner_id, ids)
            return link

    def list_by_owner(self, owner_id: int) -> list[ShareLink]:
        """Return all ShareLinks created by owner_id, newest first."""
        if not self._db_manager.has_tree(self._tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._tree_name)
        links: list[ShareLink] = []
        for internal_id in self._read_owner_share_ids(owner_id):
            raw = tree.get(internal_id)
            if raw is not None:
                links.append(_deserialize_share(raw))
        return sorted(links, key=lambda item: item.created_at, reverse=True)

    def delete_share(self, share_id: str) -> None:
        """Atomically delete a share link and clean up indexes."""
        with self._db_manager.transaction():
            link = self.get_by_share_id(share_id)
            if link is None:
                raise NotFoundError("Share link was not found.")
            self._db_manager.db.open_tree(self._tree_name).delete(link.id)
            self._index.delete(SHARE_NAMESPACE, link.share_id)
            remaining = [
                existing
                for existing in self._read_owner_share_ids(link.owner_id)
                if existing != link.id
            ]
            self._write_owner_share_ids(link.owner_id, remaining)

    def increment_downloads(self, share_id: str) -> ShareLink:
        """Atomically increment download_count on a ShareLink."""
        with self._db_manager.transaction():
            link = self.get_by_share_id(share_id)
            if link is None:
                raise NotFoundError("Share link was not found.")
            updated = ShareLink(
                id=link.id,
                share_id=link.share_id,
                bucket_id=link.bucket_id,
                bucket_name=link.bucket_name,
                object_key=link.object_key,
                owner_id=link.owner_id,
                created_at=link.created_at,
                expires_at=link.expires_at,
                password_hash=link.password_hash,
                download_count=link.download_count + 1,
            )
            self._db_manager.get_or_create_tree(self._tree_name).put(
                updated.id,
                _serialize_share(updated),
            )
            return updated

    def delete_all_for_user(self, owner_id: int) -> int:
        """Permanently delete all share link records and indexes owned by owner_id."""
        with self._db_manager.transaction():
            ids = self._read_owner_share_ids(owner_id)
            if not ids:
                return 0
            deleted = 0
            if self._db_manager.has_tree(self._tree_name):
                tree = self._db_manager.db.open_tree(self._tree_name)
                for internal_id in ids:
                    raw = tree.get(internal_id)
                    if raw is not None:
                        link = _deserialize_share(raw)
                        self._index.delete(SHARE_NAMESPACE, link.share_id)
                        tree.delete(internal_id)
                        deleted += 1
            self._write_owner_share_ids(owner_id, [])
            return deleted
