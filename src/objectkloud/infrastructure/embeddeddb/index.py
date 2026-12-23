"""Collision-safe string-to-int64 identifier index backed by EmbeddedDB."""

from __future__ import annotations

from objectkloud.core.exceptions import ValidationError
from objectkloud.infrastructure.embeddeddb.codec import (
    bucket_key_for,
    read_bucket,
    write_bucket,
)
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager
from objectkloud.infrastructure.embeddeddb.sequences import EmbeddedDBSequenceAllocator

STRING_TO_ID_TREE = "_string_to_id"


class EmbeddedDBIdentifierIndex:
    """Maps string identifiers (e.g., bucket names, object paths) to unique int64 IDs."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        sequences: EmbeddedDBSequenceAllocator | None = None,
        tree_name: str = STRING_TO_ID_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._sequences = sequences or EmbeddedDBSequenceAllocator(db_manager)
        self._tree_name = tree_name

    @staticmethod
    def _validate_parts(namespace: str, key: str) -> tuple[str, str]:
        clean_ns = namespace.strip()
        if not clean_ns:
            raise ValidationError("Identifier namespace must not be empty.")
        if not key:
            raise ValidationError("Identifier key must not be empty.")
        return clean_ns, key

    @staticmethod
    def _bucket_key(namespace: str, key: str) -> int:
        # Null byte separates namespace and key so ("a/b", "c") never collides with ("a", "b/c").
        return bucket_key_for(f"{namespace}\x00{key}")

    def max_id(self, namespace: str) -> int:
        """Return the highest monotonic ID allocated for namespace, or 0 if unused."""
        clean_ns = namespace.strip()
        if not clean_ns:
            raise ValidationError("Identifier namespace must not be empty.")
        return self._sequences.current_id(f"id:{clean_ns}")

    def get_id(self, namespace: str, key: str) -> int | None:
        """Look up the 64-bit integer ID for (namespace, key), or return None."""
        clean_ns, clean_key = self._validate_parts(namespace, key)
        if not self._db_manager.has_tree(self._tree_name):
            return None

        tree = self._db_manager.db.open_tree(self._tree_name)
        entries = read_bucket(tree, self._bucket_key(clean_ns, clean_key))
        for entry in entries:
            if entry.get("ns") == clean_ns and entry.get("k") == clean_key:
                return int(entry["id"])
        return None

    def get_or_create_id(self, namespace: str, key: str) -> tuple[int, bool]:
        """Return (id, created), atomically assigning a monotonic ID for new keys."""
        clean_ns, clean_key = self._validate_parts(namespace, key)
        bkey = self._bucket_key(clean_ns, clean_key)

        with self._db_manager.transaction():
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            entries = read_bucket(tree, bkey)

            for entry in entries:
                if entry.get("ns") == clean_ns and entry.get("k") == clean_key:
                    return int(entry["id"]), False

            new_id = self._sequences.next_id(f"id:{clean_ns}")
            entries.append({"ns": clean_ns, "k": clean_key, "id": new_id})
            write_bucket(tree, bkey, entries)
            return new_id, True

    def bind_id(self, namespace: str, key: str, identifier: int) -> bool:
        """Atomically map (namespace, key) to an existing integer ID if unused."""
        clean_ns, clean_key = self._validate_parts(namespace, key)
        bkey = self._bucket_key(clean_ns, clean_key)

        with self._db_manager.transaction():
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            entries = read_bucket(tree, bkey)
            for entry in entries:
                if entry.get("ns") == clean_ns and entry.get("k") == clean_key:
                    return False
            entries.append({"ns": clean_ns, "k": clean_key, "id": identifier})
            write_bucket(tree, bkey, entries)
            return True

    def delete(self, namespace: str, key: str) -> bool:
        """Remove (namespace, key) from the index. Returns True if an entry was removed."""
        clean_ns, clean_key = self._validate_parts(namespace, key)
        if not self._db_manager.has_tree(self._tree_name):
            return False

        bkey = self._bucket_key(clean_ns, clean_key)
        with self._db_manager.transaction():
            tree = self._db_manager.db.open_tree(self._tree_name)
            entries = read_bucket(tree, bkey)
            remaining = [
                entry
                for entry in entries
                if not (entry.get("ns") == clean_ns and entry.get("k") == clean_key)
            ]
            if len(remaining) == len(entries):
                return False
            write_bucket(tree, bkey, remaining)
            return True
