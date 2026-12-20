"""EmbeddedDB-backed object metadata repository and atomic accounting coordinator."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime
from typing import Any

from objectkloud.application.objects import SegmentWriteReceipt
from objectkloud.core.exceptions import AuthorizationError, NotFoundError, ObjectKloudError
from objectkloud.domain.objects import ObjectExtent, ObjectMetadata
from objectkloud.infrastructure.embeddeddb.bucket_repository import EmbeddedDBBucketRepository
from objectkloud.infrastructure.embeddeddb.codec import decode_json, encode_json
from objectkloud.infrastructure.embeddeddb.index import EmbeddedDBIdentifierIndex
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager
from objectkloud.infrastructure.embeddeddb.user_repository import EmbeddedDBUserRepository

OBJECTS_TREE = "objects"
BUCKET_OBJECTS_TREE = "_bucket_objects"
OBJECT_NAMESPACE = "objects"


def _serialize_object(obj: ObjectMetadata) -> bytes:
    return encode_json(
        {
            "id": obj.id,
            "bucket_id": obj.bucket_id,
            "key": obj.key,
            "owner_id": obj.owner_id,
            "size_bytes": obj.size_bytes,
            "sha256": obj.sha256,
            "content_type": obj.content_type,
            "segment_id": obj.segment_id,
            "offset": obj.offset,
            "length": obj.length,
            "created_at": obj.created_at.isoformat(),
            "updated_at": obj.updated_at.isoformat(),
            "encryption": obj.encryption,
            "parts": [
                {
                    "segment_id": part.segment_id,
                    "offset": part.offset,
                    "length": part.length,
                }
                for part in obj.parts
            ],
        }
    )


def _deserialize_object(raw: bytes) -> ObjectMetadata:
    data: dict[str, Any] = decode_json(raw)
    encryption = data.get("encryption")
    raw_parts = data.get("parts") or []
    parts = tuple(
        ObjectExtent(
            segment_id=int(part["segment_id"]),
            offset=int(part["offset"]),
            length=int(part["length"]),
        )
        for part in raw_parts
        if isinstance(part, dict)
    )
    return ObjectMetadata(
        id=int(data["id"]),
        bucket_id=int(data["bucket_id"]),
        key=str(data["key"]),
        owner_id=int(data["owner_id"]),
        size_bytes=int(data["size_bytes"]),
        sha256=str(data["sha256"]),
        content_type=str(data["content_type"]),
        segment_id=int(data["segment_id"]),
        offset=int(data["offset"]),
        length=int(data["length"]),
        created_at=datetime.fromisoformat(str(data["created_at"])),
        updated_at=datetime.fromisoformat(str(data["updated_at"])),
        encryption=dict(encryption) if isinstance(encryption, dict) else None,
        parts=parts,
    )


class EmbeddedDBObjectRepository:
    """Stores ObjectMetadata in 'objects' tree and coordinates bucket/quota accounting."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        *,
        user_repo: EmbeddedDBUserRepository | None = None,
        bucket_repo: EmbeddedDBBucketRepository | None = None,
        index: EmbeddedDBIdentifierIndex | None = None,
        tree_name: str = OBJECTS_TREE,
        bucket_index_tree_name: str = BUCKET_OBJECTS_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._index = index or EmbeddedDBIdentifierIndex(db_manager)
        self._user_repo = user_repo or EmbeddedDBUserRepository(db_manager, index=self._index)
        self._bucket_repo = bucket_repo or EmbeddedDBBucketRepository(db_manager, index=self._index)
        self._tree_name = tree_name
        self._bucket_index_tree_name = bucket_index_tree_name

    @staticmethod
    def _scoped_key(bucket_id: int, key: str) -> str:
        return f"{bucket_id}/{key}"

    def _read_bucket_object_ids(self, bucket_id: int) -> list[int]:
        if not self._db_manager.has_tree(self._bucket_index_tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._bucket_index_tree_name)
        raw = tree.get(bucket_id)
        if raw is None:
            return []
        decoded = decode_json(raw)
        if not isinstance(decoded, list):
            raise ObjectKloudError(
                "Corrupt bucket object index encountered in EmbeddedDB.",
                code="storage_corrupt",
            )
        return [int(obj_id) for obj_id in decoded]

    def _write_bucket_object_ids(self, bucket_id: int, object_ids: list[int]) -> None:
        if not object_ids:
            if self._db_manager.has_tree(self._bucket_index_tree_name):
                self._db_manager.db.open_tree(self._bucket_index_tree_name).delete(bucket_id)
            return
        tree = self._db_manager.get_or_create_tree(self._bucket_index_tree_name)
        tree.put(bucket_id, encode_json(object_ids))

    def get_by_id(self, object_id: int) -> ObjectMetadata | None:
        """Load ObjectMetadata by integer ID from the 'objects' tree."""
        if not self._db_manager.has_tree(self._tree_name):
            return None
        raw = self._db_manager.db.open_tree(self._tree_name).get(object_id)
        if raw is None:
            return None
        return _deserialize_object(raw)

    def get_by_key(self, bucket_id: int, key: str) -> ObjectMetadata | None:
        """Resolve (bucket_id, key) via '_string_to_id' and fetch ObjectMetadata."""
        object_id = self._index.get_id(OBJECT_NAMESPACE, self._scoped_key(bucket_id, key))
        if object_id is None:
            return None
        return self.get_by_id(object_id)

    def list_by_bucket(
        self,
        bucket_id: int,
        *,
        prefix: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> tuple[list[ObjectMetadata], int]:
        """List objects in bucket_id using '_bucket_objects' index with prefix & pagination."""
        object_ids = self._read_bucket_object_ids(bucket_id)
        items: list[ObjectMetadata] = []
        for obj_id in object_ids:
            obj = self.get_by_id(obj_id)
            if obj is None:
                continue
            if prefix and not obj.key.startswith(prefix):
                continue
            items.append(obj)

        items.sort(key=lambda item: item.key)
        total = len(items)
        return items[offset : offset + limit], total

    def list_all(self) -> list[ObjectMetadata]:
        """Return all live ObjectMetadata records across all buckets."""
        max_object_id = self._index.max_id(OBJECT_NAMESPACE)
        if max_object_id <= 0 or not self._db_manager.has_tree(self._tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._tree_name)
        items: list[ObjectMetadata] = []
        for object_id in range(1, max_object_id + 1):
            raw = tree.get(object_id)
            if raw is not None:
                items.append(_deserialize_object(raw))
        return items

    def save_object_with_accounting(
        self,
        *,
        bucket_id: int,
        key: str,
        owner_id: int,
        content_type: str,
        receipt: SegmentWriteReceipt,
        timestamp: datetime,
        encryption: dict[str, str] | None = None,
        parts: tuple[ObjectExtent, ...] = (),
    ) -> ObjectMetadata:
        """Atomically persist object metadata, update bucket stats, and reserve user quota."""
        with self._db_manager.transaction():
            bucket = self._bucket_repo.get_by_id(bucket_id)
            if bucket is None:
                raise NotFoundError(f"Bucket {bucket_id} was not found.")
            if not bucket.is_owned_by(owner_id):
                raise AuthorizationError(
                    f"You do not have permission to write to bucket '{bucket.name}'."
                )

            scoped = self._scoped_key(bucket_id, key)
            object_id, created = self._index.get_or_create_id(OBJECT_NAMESPACE, scoped)
            if created:
                delta_bytes = receipt.length
                count_delta = 1
                created_at = timestamp
            else:
                existing = self.get_by_id(object_id)
                old_size = existing.size_bytes if existing is not None else 0
                delta_bytes = receipt.length - old_size
                count_delta = 0
                created_at = existing.created_at if existing is not None else timestamp

            self._user_repo.adjust_used_bytes(owner_id, delta_bytes)
            self._bucket_repo.adjust_stats(
                bucket_id,
                count_delta=count_delta,
                bytes_delta=delta_bytes,
            )

            metadata = ObjectMetadata(
                id=object_id,
                bucket_id=bucket_id,
                key=key,
                owner_id=owner_id,
                size_bytes=receipt.length,
                sha256=receipt.sha256,
                content_type=content_type,
                segment_id=receipt.segment_id,
                offset=receipt.offset,
                length=receipt.length,
                created_at=created_at,
                updated_at=timestamp,
                encryption=encryption,
                parts=parts,
            )
            objects_tree = self._db_manager.get_or_create_tree(self._tree_name)
            objects_tree.put(metadata.id, _serialize_object(metadata))

            if created:
                bucket_ids = self._read_bucket_object_ids(bucket_id)
                if metadata.id not in bucket_ids:
                    bucket_ids.append(metadata.id)
                    self._write_bucket_object_ids(bucket_id, bucket_ids)

            return metadata

    def update_extents_if_unchanged(
        self,
        *,
        updates: dict[int, tuple[tuple[ObjectExtent, ...], tuple[ObjectExtent, ...]]],
    ) -> int:
        """Atomically update physical extents for objects still matching expected old extents."""
        if not updates:
            return 0
        with self._db_manager.transaction():
            if not self._db_manager.has_tree(self._tree_name):
                return 0
            objects_tree = self._db_manager.db.open_tree(self._tree_name)
            updated_count = 0
            for object_id, (expected_old, new_extents) in updates.items():
                raw = objects_tree.get(object_id)
                if raw is None or not new_extents:
                    continue
                current = _deserialize_object(raw)
                if current.extents() != expected_old:
                    continue
                first = new_extents[0]
                if current.parts:
                    rebound = replace(
                        current,
                        segment_id=first.segment_id,
                        offset=first.offset,
                        parts=new_extents,
                    )
                else:
                    rebound = replace(
                        current,
                        segment_id=first.segment_id,
                        offset=first.offset,
                        length=first.length,
                    )
                objects_tree.put(rebound.id, _serialize_object(rebound))
                updated_count += 1
            return updated_count

    def delete_object_with_accounting(self, *, bucket_id: int, key: str) -> ObjectMetadata:
        """Atomically delete object metadata, decrement bucket stats, and release quota."""
        with self._db_manager.transaction():
            scoped = self._scoped_key(bucket_id, key)
            object_id = self._index.get_id(OBJECT_NAMESPACE, scoped)
            if object_id is None:
                raise NotFoundError(f"Object '{key}' was not found.")

            existing = self.get_by_id(object_id)
            if existing is None:
                raise NotFoundError(f"Object '{key}' was not found.")

            self._db_manager.db.open_tree(self._tree_name).delete(existing.id)
            self._index.delete(OBJECT_NAMESPACE, scoped)

            remaining_ids = [
                existing_id
                for existing_id in self._read_bucket_object_ids(bucket_id)
                if existing_id != existing.id
            ]
            self._write_bucket_object_ids(bucket_id, remaining_ids)

            self._bucket_repo.adjust_stats(
                bucket_id,
                count_delta=-1,
                bytes_delta=-existing.size_bytes,
            )
            self._user_repo.adjust_used_bytes(existing.owner_id, -existing.size_bytes)
            return existing
