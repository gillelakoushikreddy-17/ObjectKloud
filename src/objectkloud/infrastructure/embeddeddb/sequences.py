"""Monotonic 64-bit sequence allocator backed by EmbeddedDB."""

from __future__ import annotations

from objectkloud.core.exceptions import ValidationError
from objectkloud.infrastructure.embeddeddb.codec import (
    MAX_INT64,
    bucket_key_for,
    read_bucket,
    write_bucket,
)
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager

SEQUENCES_TREE = "_sequences"


class EmbeddedDBSequenceAllocator:
    """Allocates persistent, strictly increasing signed 64-bit integer IDs."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        tree_name: str = SEQUENCES_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._tree_name = tree_name

    @staticmethod
    def _validate_sequence_name(sequence_name: str) -> str:
        normalized = sequence_name.strip()
        if not normalized:
            raise ValidationError("Sequence name must not be empty.")
        return normalized

    def current_id(self, sequence_name: str) -> int:
        """Return the latest allocated ID for sequence_name, or 0 if not yet allocated."""
        name = self._validate_sequence_name(sequence_name)
        if not self._db_manager.has_tree(self._tree_name):
            return 0

        tree = self._db_manager.db.open_tree(self._tree_name)
        entries = read_bucket(tree, bucket_key_for(name))
        for entry in entries:
            if entry.get("name") == name:
                return int(entry["value"])
        return 0

    def next_id(self, sequence_name: str) -> int:
        """Atomically increment and return the next 64-bit ID for sequence_name."""
        name = self._validate_sequence_name(sequence_name)
        bkey = bucket_key_for(name)

        with self._db_manager.transaction():
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            entries = read_bucket(tree, bkey)

            for entry in entries:
                if entry.get("name") == name:
                    next_value = int(entry["value"]) + 1
                    if next_value > MAX_INT64:
                        raise OverflowError(f"Sequence '{name}' exceeded signed 64-bit limit.")
                    entry["value"] = next_value
                    write_bucket(tree, bkey, entries)
                    return next_value

            entries.append({"name": name, "value": 1})
            write_bucket(tree, bkey, entries)
            return 1
