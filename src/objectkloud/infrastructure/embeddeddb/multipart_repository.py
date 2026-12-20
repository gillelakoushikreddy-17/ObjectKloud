"""EmbeddedDB-backed repository for S3-style multipart upload sessions and parts."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime
from typing import Any

from objectkloud.application.objects import SegmentWriteReceipt
from objectkloud.core.exceptions import ConflictError, NotFoundError, ObjectKloudError
from objectkloud.domain.multipart import MultipartPart, MultipartUpload
from objectkloud.domain.objects import ObjectExtent, ObjectMetadata
from objectkloud.infrastructure.embeddeddb.codec import decode_json, encode_json
from objectkloud.infrastructure.embeddeddb.index import EmbeddedDBIdentifierIndex
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager
from objectkloud.infrastructure.embeddeddb.object_repository import EmbeddedDBObjectRepository

MULTIPART_UPLOADS_TREE = "multipart_uploads"
BUCKET_UPLOADS_TREE = "_bucket_uploads"
MULTIPART_NAMESPACE = "multipart_uploads"


def _serialize_part(part: MultipartPart) -> dict[str, Any]:
    return {
        "part_number": part.part_number,
        "size_bytes": part.size_bytes,
        "sha256": part.sha256,
        "segment_id": part.segment_id,
        "offset": part.offset,
        "length": part.length,
        "uploaded_at": part.uploaded_at.isoformat(),
    }


def _deserialize_part(data: dict[str, Any]) -> MultipartPart:
    return MultipartPart(
        part_number=int(data["part_number"]),
        size_bytes=int(data["size_bytes"]),
        sha256=str(data["sha256"]),
        segment_id=int(data["segment_id"]),
        offset=int(data["offset"]),
        length=int(data["length"]),
        uploaded_at=datetime.fromisoformat(str(data["uploaded_at"])),
    )


def _serialize_upload(upload: MultipartUpload) -> bytes:
    return encode_json(
        {
            "id": upload.id,
            "upload_id": upload.upload_id,
            "bucket_id": upload.bucket_id,
            "key": upload.key,
            "owner_id": upload.owner_id,
            "content_type": upload.content_type,
            "parts": [_serialize_part(part) for part in upload.parts],
            "created_at": upload.created_at.isoformat(),
            "updated_at": upload.updated_at.isoformat(),
            "encryption": upload.encryption,
        }
    )


def _deserialize_upload(raw: bytes) -> MultipartUpload:
    data: dict[str, Any] = decode_json(raw)
    encryption = data.get("encryption")
    raw_parts = data.get("parts") or []
    parts = tuple(
        sorted(
            (_deserialize_part(item) for item in raw_parts if isinstance(item, dict)),
            key=lambda p: p.part_number,
        )
    )
    return MultipartUpload(
        id=int(data["id"]),
        upload_id=str(data["upload_id"]),
        bucket_id=int(data["bucket_id"]),
        key=str(data["key"]),
        owner_id=int(data["owner_id"]),
        content_type=str(data["content_type"]),
        parts=parts,
        created_at=datetime.fromisoformat(str(data["created_at"])),
        updated_at=datetime.fromisoformat(str(data["updated_at"])),
        encryption=dict(encryption) if isinstance(encryption, dict) else None,
    )


class EmbeddedDBMultipartRepository:
    """Persists active multipart uploads and transitions completed uploads atomically."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        *,
        object_repo: EmbeddedDBObjectRepository,
        index: EmbeddedDBIdentifierIndex | None = None,
        tree_name: str = MULTIPART_UPLOADS_TREE,
        bucket_index_tree_name: str = BUCKET_UPLOADS_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._object_repo = object_repo
        self._index = index or EmbeddedDBIdentifierIndex(db_manager)
        self._tree_name = tree_name
        self._bucket_index_tree_name = bucket_index_tree_name

    def _read_bucket_upload_ids(self, bucket_id: int) -> list[int]:
        if not self._db_manager.has_tree(self._bucket_index_tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._bucket_index_tree_name)
        raw = tree.get(bucket_id)
        if raw is None:
            return []
        decoded = decode_json(raw)
        if not isinstance(decoded, list):
            raise ObjectKloudError(
                "Corrupt bucket multipart upload index in EmbeddedDB.",
                code="storage_corrupt",
            )
        return [int(item_id) for item_id in decoded]

    def _write_bucket_upload_ids(self, bucket_id: int, upload_ids: list[int]) -> None:
        if not upload_ids:
            if self._db_manager.has_tree(self._bucket_index_tree_name):
                self._db_manager.db.open_tree(self._bucket_index_tree_name).delete(bucket_id)
            return
        tree = self._db_manager.get_or_create_tree(self._bucket_index_tree_name)
        tree.put(bucket_id, encode_json(upload_ids))

    def _get_by_internal_id(self, internal_id: int) -> MultipartUpload | None:
        if not self._db_manager.has_tree(self._tree_name):
            return None
        raw = self._db_manager.db.open_tree(self._tree_name).get(internal_id)
        if raw is None:
            return None
        return _deserialize_upload(raw)

    def _remove_upload_records(self, upload: MultipartUpload) -> None:
        if self._db_manager.has_tree(self._tree_name):
            self._db_manager.db.open_tree(self._tree_name).delete(upload.id)
        self._index.delete(MULTIPART_NAMESPACE, upload.upload_id)
        remaining = [
            existing_id
            for existing_id in self._read_bucket_upload_ids(upload.bucket_id)
            if existing_id != upload.id
        ]
        self._write_bucket_upload_ids(upload.bucket_id, remaining)

    def get_by_upload_id(self, upload_id: str) -> MultipartUpload | None:
        """Load an active MultipartUpload by its external upload_id string."""
        internal_id = self._index.get_id(MULTIPART_NAMESPACE, upload_id)
        if internal_id is None:
            return None
        return self._get_by_internal_id(internal_id)

    def list_by_bucket(self, bucket_id: int) -> list[MultipartUpload]:
        """List all active multipart uploads in bucket_id sorted by creation time."""
        internal_ids = self._read_bucket_upload_ids(bucket_id)
        uploads: list[MultipartUpload] = []
        for internal_id in internal_ids:
            upload = self._get_by_internal_id(internal_id)
            if upload is not None:
                uploads.append(upload)
        return sorted(uploads, key=lambda item: (item.created_at, item.upload_id))

    def list_all(self) -> list[MultipartUpload]:
        """List all active multipart uploads across all buckets."""
        max_upload_id = self._index.max_id(MULTIPART_NAMESPACE)
        if max_upload_id <= 0 or not self._db_manager.has_tree(self._tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._tree_name)
        uploads: list[MultipartUpload] = []
        for internal_id in range(1, max_upload_id + 1):
            raw = tree.get(internal_id)
            if raw is not None:
                uploads.append(_deserialize_upload(raw))
        return uploads

    def create_upload(
        self,
        *,
        upload_id: str,
        bucket_id: int,
        key: str,
        owner_id: int,
        content_type: str,
        timestamp: datetime,
        encryption: dict[str, str] | None = None,
    ) -> MultipartUpload:
        """Atomically allocate and persist a new multipart upload session."""
        with self._db_manager.transaction():
            internal_id, created = self._index.get_or_create_id(MULTIPART_NAMESPACE, upload_id)
            if not created:
                raise ConflictError(f"Multipart upload '{upload_id}' already exists.")

            upload = MultipartUpload(
                id=internal_id,
                upload_id=upload_id,
                bucket_id=bucket_id,
                key=key,
                owner_id=owner_id,
                content_type=content_type,
                parts=(),
                created_at=timestamp,
                updated_at=timestamp,
                encryption=encryption,
            )
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            tree.put(upload.id, _serialize_upload(upload))

            bucket_uploads = self._read_bucket_upload_ids(bucket_id)
            if upload.id not in bucket_uploads:
                bucket_uploads.append(upload.id)
                self._write_bucket_upload_ids(bucket_id, bucket_uploads)

            return upload

    def upsert_part(
        self,
        *,
        upload_id: str,
        part: MultipartPart,
        timestamp: datetime,
    ) -> MultipartUpload:
        """Atomically record or replace an uploaded part inside an active session."""
        with self._db_manager.transaction():
            upload = self.get_by_upload_id(upload_id)
            if upload is None:
                raise NotFoundError(f"Multipart upload '{upload_id}' was not found.")
            updated = upload.with_upserted_part(part, timestamp)
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            tree.put(updated.id, _serialize_upload(updated))
            return updated

    def delete_upload(self, upload_id: str) -> MultipartUpload:
        """Atomically delete an active multipart upload and its bucket index entry."""
        with self._db_manager.transaction():
            upload = self.get_by_upload_id(upload_id)
            if upload is None:
                raise NotFoundError(f"Multipart upload '{upload_id}' was not found.")
            self._remove_upload_records(upload)
            return upload

    def complete_upload(
        self,
        *,
        upload_id: str,
        selected_parts: Sequence[MultipartPart],
        composite_etag: str,
        timestamp: datetime,
    ) -> ObjectMetadata:
        """Atomically promote selected multipart parts to an ObjectMetadata and delete session."""
        if not selected_parts:
            raise ObjectKloudError("Cannot complete multipart upload without parts.")

        with self._db_manager.transaction():
            upload = self.get_by_upload_id(upload_id)
            if upload is None:
                raise NotFoundError(f"Multipart upload '{upload_id}' was not found.")

            extents = tuple(part.to_extent() for part in selected_parts)
            total_bytes = sum(part.size_bytes for part in selected_parts)
            first = extents[0]
            receipt = SegmentWriteReceipt(
                segment_id=first.segment_id,
                offset=first.offset,
                length=total_bytes,
                sha256=composite_etag,
            )
            metadata = self._object_repo.save_object_with_accounting(
                bucket_id=upload.bucket_id,
                key=upload.key,
                owner_id=upload.owner_id,
                content_type=upload.content_type,
                receipt=receipt,
                timestamp=timestamp,
                encryption=upload.encryption,
                parts=extents,
            )
            self._remove_upload_records(upload)
            return metadata

    def update_part_extents_if_unchanged(
        self,
        *,
        updates: dict[tuple[int, int], tuple[ObjectExtent, ObjectExtent]],
    ) -> int:
        """Atomically update physical pointers for active multipart parts matching old extents."""
        if not updates:
            return 0
        with self._db_manager.transaction():
            if not self._db_manager.has_tree(self._tree_name):
                return 0
            tree = self._db_manager.db.open_tree(self._tree_name)
            by_upload_id: dict[int, list[tuple[int, ObjectExtent, ObjectExtent]]] = {}
            for (internal_id, part_number), (old_ext, new_ext) in updates.items():
                by_upload_id.setdefault(internal_id, []).append((part_number, old_ext, new_ext))

            updated_parts = 0
            for internal_id, changes in by_upload_id.items():
                raw = tree.get(internal_id)
                if raw is None:
                    continue
                upload = _deserialize_upload(raw)
                parts_map = {part.part_number: part for part in upload.parts}
                changed = False
                for part_number, old_ext, new_ext in changes:
                    part = parts_map.get(part_number)
                    if part is None or part.to_extent() != old_ext:
                        continue
                    parts_map[part_number] = replace(
                        part,
                        segment_id=new_ext.segment_id,
                        offset=new_ext.offset,
                        length=new_ext.length,
                    )
                    changed = True
                    updated_parts += 1

                if changed:
                    ordered = tuple(parts_map[num] for num in sorted(parts_map))
                    tree.put(upload.id, _serialize_upload(replace(upload, parts=ordered)))

            return updated_parts
