"""Integration tests for EmbeddedDB sequence allocation and identifier indexing."""

from __future__ import annotations

from pathlib import Path

import pytest

from objectkloud.core.exceptions import ValidationError
from objectkloud.infrastructure.embeddeddb import (
    EmbeddedDBIdentifierIndex,
    EmbeddedDBManager,
    EmbeddedDBSequenceAllocator,
)


def test_sequence_allocator_is_monotonic_isolated_and_persistent(tmp_path: Path) -> None:
    """Verify sequences increment monotonically per name and persist across reopen."""
    db_dir = tmp_path / "seq_db"
    manager = EmbeddedDBManager(db_dir)
    manager.open()
    try:
        allocator = EmbeddedDBSequenceAllocator(manager)
        assert allocator.current_id("users") == 0

        assert allocator.next_id("users") == 1
        assert allocator.next_id("users") == 2
        assert allocator.next_id("buckets") == 1
        assert allocator.current_id("users") == 2
        assert allocator.current_id("buckets") == 1

        with pytest.raises(ValidationError, match="must not be empty"):
            allocator.next_id("   ")
    finally:
        manager.close()

    reopened = EmbeddedDBManager(db_dir)
    reopened.open()
    try:
        allocator = EmbeddedDBSequenceAllocator(reopened)
        assert allocator.current_id("users") == 2
        assert allocator.next_id("users") == 3
        assert allocator.next_id("buckets") == 2
    finally:
        reopened.close()


def test_identifier_index_crud_namespace_isolation_and_persistence(tmp_path: Path) -> None:
    """Verify string-to-int64 mapping is idempotent, isolated, deletable, and persistent."""
    db_dir = tmp_path / "index_db"
    manager = EmbeddedDBManager(db_dir)
    manager.open()
    try:
        index = EmbeddedDBIdentifierIndex(manager)

        assert index.get_id("buckets", "photos") is None

        bucket_id, created = index.get_or_create_id("buckets", "photos")
        assert created is True
        assert bucket_id == 1

        same_id, created_again = index.get_or_create_id("buckets", "photos")
        assert created_again is False
        assert same_id == bucket_id

        # Same key in a different namespace gets its own independent ID.
        user_id, user_created = index.get_or_create_id("users", "photos")
        assert user_created is True
        assert user_id == 1
        assert index.get_id("buckets", "photos") == 1

        # Null-byte namespace separator prevents ("a/b", "c") colliding with ("a", "b/c").
        id_ab, _ = index.get_or_create_id("a/b", "c")
        id_a, _ = index.get_or_create_id("a", "b/c")
        assert index.get_id("a/b", "c") == id_ab
        assert index.get_id("a", "b/c") == id_a

        assert index.delete("users", "photos") is True
        assert index.get_id("users", "photos") is None
        assert index.delete("users", "photos") is False
    finally:
        manager.close()

    reopened = EmbeddedDBManager(db_dir)
    reopened.open()
    try:
        index = EmbeddedDBIdentifierIndex(reopened)
        assert index.get_id("buckets", "photos") == 1
        assert index.get_id("users", "photos") is None
    finally:
        reopened.close()


def test_identifier_index_handles_64bit_hash_collisions_safely(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Verify identical 64-bit bucket hashes do not overwrite or alias distinct keys."""
    import objectkloud.infrastructure.embeddeddb.index as index_module
    import objectkloud.infrastructure.embeddeddb.sequences as seq_module

    # Force every hashed key in both trees to collide onto bucket key 42.
    monkeypatch.setattr(index_module, "bucket_key_for", lambda _text: 42)
    monkeypatch.setattr(seq_module, "bucket_key_for", lambda _text: 42)

    manager = EmbeddedDBManager(tmp_path / "collision_db")
    manager.open()
    try:
        index = EmbeddedDBIdentifierIndex(manager)

        id1, created1 = index.get_or_create_id("objects", "folder/alpha.bin")
        id2, created2 = index.get_or_create_id("objects", "folder/beta.bin")
        id3, created3 = index.get_or_create_id("buckets", "archive")

        assert (created1, created2, created3) == (True, True, True)
        assert id1 == 1
        assert id2 == 2
        assert id3 == 1
        assert index.get_id("objects", "folder/alpha.bin") == 1
        assert index.get_id("objects", "folder/beta.bin") == 2
        assert index.get_id("buckets", "archive") == 1

        # Deleting one colliding entry leaves the others intact.
        assert index.delete("objects", "folder/alpha.bin") is True
        assert index.get_id("objects", "folder/alpha.bin") is None
        assert index.get_id("objects", "folder/beta.bin") == 2
        assert index.get_id("buckets", "archive") == 1
    finally:
        manager.close()
