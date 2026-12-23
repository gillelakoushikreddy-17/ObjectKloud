"""EmbeddedDB-backed storage bucket and owner secondary-index repository."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from objectkloud.core.exceptions import ConflictError, NotFoundError, ObjectKloudError
from objectkloud.domain.buckets import Bucket, BucketVisibility
from objectkloud.infrastructure.embeddeddb.codec import decode_json, encode_json
from objectkloud.infrastructure.embeddeddb.index import EmbeddedDBIdentifierIndex
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager

BUCKETS_TREE = "buckets"
OWNER_BUCKETS_TREE = "_owner_buckets"
BUCKET_NAMESPACE = "buckets"


def _serialize_bucket(bucket: Bucket) -> bytes:
    return encode_json(
        {
            "id": bucket.id,
            "name": bucket.name,
            "owner_id": bucket.owner_id,
            "visibility": bucket.visibility.value,
            "object_count": bucket.object_count,
            "total_bytes": bucket.total_bytes,
            "created_at": bucket.created_at.isoformat(),
        }
    )


def _deserialize_bucket(raw: bytes) -> Bucket:
    data: dict[str, Any] = decode_json(raw)
    return Bucket(
        id=int(data["id"]),
        name=str(data["name"]),
        owner_id=int(data["owner_id"]),
        visibility=BucketVisibility(str(data["visibility"])),
        object_count=int(data["object_count"]),
        total_bytes=int(data["total_bytes"]),
        created_at=datetime.fromisoformat(str(data["created_at"])),
    )


class EmbeddedDBBucketRepository:
    """Stores buckets in 'buckets' tree and maintains an '_owner_buckets' index."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        index: EmbeddedDBIdentifierIndex | None = None,
        tree_name: str = BUCKETS_TREE,
        owner_tree_name: str = OWNER_BUCKETS_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._index = index or EmbeddedDBIdentifierIndex(db_manager)
        self._tree_name = tree_name
        self._owner_tree_name = owner_tree_name

    def _read_owner_bucket_ids(self, owner_id: int) -> list[int]:
        if not self._db_manager.has_tree(self._owner_tree_name):
            return []
        owner_tree = self._db_manager.db.open_tree(self._owner_tree_name)
        raw = owner_tree.get(owner_id)
        if raw is None:
            return []
        decoded = decode_json(raw)
        if not isinstance(decoded, list):
            raise ObjectKloudError(
                "Corrupt owner bucket index encountered in EmbeddedDB.",
                code="storage_corrupt",
            )
        return [int(bucket_id) for bucket_id in decoded]

    def _write_owner_bucket_ids(self, owner_id: int, bucket_ids: list[int]) -> None:
        if not bucket_ids:
            if self._db_manager.has_tree(self._owner_tree_name):
                self._db_manager.db.open_tree(self._owner_tree_name).delete(owner_id)
            return

        owner_tree = self._db_manager.get_or_create_tree(self._owner_tree_name)
        owner_tree.put(owner_id, encode_json(bucket_ids))

    def get_by_id(self, bucket_id: int) -> Bucket | None:
        """Load a Bucket by numeric ID from the 'buckets' tree."""
        if not self._db_manager.has_tree(self._tree_name):
            return None
        tree = self._db_manager.db.open_tree(self._tree_name)
        raw = tree.get(bucket_id)
        if raw is None:
            return None
        return _deserialize_bucket(raw)

    def get_by_name(self, name: str) -> Bucket | None:
        """Resolve bucket name via '_string_to_id' and fetch the Bucket record."""
        bucket_id = self._index.get_id(BUCKET_NAMESPACE, name)
        if bucket_id is None:
            return None
        return self.get_by_id(bucket_id)

    def list_by_owner(self, owner_id: int) -> list[Bucket]:
        """Return all buckets owned by owner_id via the '_owner_buckets' secondary index."""
        bucket_ids = self._read_owner_bucket_ids(owner_id)
        buckets: list[Bucket] = []
        for bucket_id in bucket_ids:
            bucket = self.get_by_id(bucket_id)
            if bucket is not None:
                buckets.append(bucket)
        return sorted(buckets, key=lambda b: b.name)

    def list_public(self) -> list[Bucket]:
        """Return all public_read buckets across all users sorted by name."""
        max_id = self._index.max_id(BUCKET_NAMESPACE)
        if max_id <= 0 or not self._db_manager.has_tree(self._tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._tree_name)
        public_buckets: list[Bucket] = []
        for bucket_id in range(1, max_id + 1):
            raw = tree.get(bucket_id)
            if raw is None:
                continue
            bucket = _deserialize_bucket(raw)
            if bucket.visibility is BucketVisibility.PUBLIC_READ:
                public_buckets.append(bucket)
        return sorted(public_buckets, key=lambda b: b.name)

    def create_bucket(
        self,
        *,
        name: str,
        owner_id: int,
        visibility: BucketVisibility,
        created_at: datetime,
    ) -> Bucket:
        """Atomically reserve bucket ID, store Bucket, and add to '_owner_buckets'."""
        with self._db_manager.transaction():
            bucket_id, created = self._index.get_or_create_id(BUCKET_NAMESPACE, name)
            if not created:
                raise ConflictError(f"Bucket '{name}' already exists.")

            bucket = Bucket(
                id=bucket_id,
                name=name,
                owner_id=owner_id,
                visibility=visibility,
                object_count=0,
                total_bytes=0,
                created_at=created_at,
            )
            buckets_tree = self._db_manager.get_or_create_tree(self._tree_name)
            buckets_tree.put(bucket.id, _serialize_bucket(bucket))

            owner_ids = self._read_owner_bucket_ids(owner_id)
            if bucket.id not in owner_ids:
                owner_ids.append(bucket.id)
                self._write_owner_bucket_ids(owner_id, owner_ids)

            return bucket

    def delete_bucket(self, bucket_id: int) -> None:
        """Atomically verify emptiness and remove bucket + all secondary indexes."""
        with self._db_manager.transaction():
            bucket = self.get_by_id(bucket_id)
            if bucket is None:
                raise NotFoundError(f"Bucket {bucket_id} not found.")

            bucket.ensure_deletable()

            buckets_tree = self._db_manager.db.open_tree(self._tree_name)
            buckets_tree.delete(bucket.id)
            self._index.delete(BUCKET_NAMESPACE, bucket.name)

            remaining_ids = [
                existing_id
                for existing_id in self._read_owner_bucket_ids(bucket.owner_id)
                if existing_id != bucket.id
            ]
            self._write_owner_bucket_ids(bucket.owner_id, remaining_ids)

    def update_visibility(self, bucket_id: int, visibility: BucketVisibility) -> Bucket:
        """Atomically update bucket visibility inside a transaction."""
        with self._db_manager.transaction():
            bucket = self.get_by_id(bucket_id)
            if bucket is None:
                raise NotFoundError(f"Bucket {bucket_id} not found.")
            updated = bucket.with_visibility(visibility)
            buckets_tree = self._db_manager.get_or_create_tree(self._tree_name)
            buckets_tree.put(updated.id, _serialize_bucket(updated))
            return updated

    def adjust_stats(
        self,
        bucket_id: int,
        *,
        count_delta: int,
        bytes_delta: int,
    ) -> Bucket:
        """Atomically update object_count and total_bytes inside a transaction."""
        with self._db_manager.transaction():
            bucket = self.get_by_id(bucket_id)
            if bucket is None:
                raise NotFoundError(f"Bucket {bucket_id} not found.")

            updated = bucket.with_object_delta(
                count_delta=count_delta,
                bytes_delta=bytes_delta,
            )
            buckets_tree = self._db_manager.get_or_create_tree(self._tree_name)
            buckets_tree.put(updated.id, _serialize_bucket(updated))
            return updated
