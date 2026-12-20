"""Integration tests for EmbeddedDBBucketRepository and '_owner_buckets' index."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest

from objectkloud.core.exceptions import ConflictError, NotFoundError
from objectkloud.domain.buckets import BucketVisibility
from objectkloud.infrastructure.embeddeddb import (
    EmbeddedDBBucketRepository,
    EmbeddedDBManager,
)


def test_bucket_repository_creates_lists_persists_and_cleans_up_indexes(
    tmp_path: Path,
) -> None:
    """Verify bucket CRUD, global uniqueness, owner secondary index, and cleanup."""
    db_dir = tmp_path / "buckets_db"
    manager = EmbeddedDBManager(db_dir)
    manager.open()
    try:
        repo = EmbeddedDBBucketRepository(manager)

        b1 = repo.create_bucket(
            name="photos-2026",
            owner_id=1,
            visibility=BucketVisibility.PRIVATE,
            created_at=datetime.now(tz=UTC),
        )
        b2 = repo.create_bucket(
            name="archive",
            owner_id=1,
            visibility=BucketVisibility.PUBLIC_READ,
            created_at=datetime.now(tz=UTC),
        )
        b3 = repo.create_bucket(
            name="bob-drive",
            owner_id=2,
            visibility=BucketVisibility.PRIVATE,
            created_at=datetime.now(tz=UTC),
        )

        assert (b1.id, b2.id, b3.id) == (1, 2, 3)
        assert "buckets" in manager.db.list_trees()
        assert "_owner_buckets" in manager.db.list_trees()

        # Global namespace: another user cannot create a bucket with an existing name.
        with pytest.raises(ConflictError, match="already exists"):
            repo.create_bucket(
                name="photos-2026",
                owner_id=2,
                visibility=BucketVisibility.PRIVATE,
                created_at=datetime.now(tz=UTC),
            )

        # Owner secondary index returns only that owner's buckets, sorted by name.
        owner1_buckets = repo.list_by_owner(1)
        assert [b.name for b in owner1_buckets] == ["archive", "photos-2026"]
        assert [b.name for b in repo.list_by_owner(2)] == ["bob-drive"]
        assert repo.list_by_owner(999) == []

        # Non-empty buckets cannot be deleted at the repository boundary either.
        updated = repo.adjust_stats(b1.id, count_delta=1, bytes_delta=512)
        assert updated.object_count == 1
        assert updated.total_bytes == 512
        with pytest.raises(ConflictError, match="not empty"):
            repo.delete_bucket(b1.id)

        # Deleting an empty bucket removes it from buckets, _string_to_id, and _owner_buckets.
        repo.delete_bucket(b2.id)
        assert repo.get_by_id(b2.id) is None
        assert repo.get_by_name("archive") is None
        assert [b.name for b in repo.list_by_owner(1)] == ["photos-2026"]

        with pytest.raises(NotFoundError):
            repo.delete_bucket(999)
    finally:
        manager.close()

    # Verify persistence after reopen and reusability of deleted bucket name.
    reopened = EmbeddedDBManager(db_dir)
    reopened.open()
    try:
        repo = EmbeddedDBBucketRepository(reopened)
        assert [b.name for b in repo.list_by_owner(1)] == ["photos-2026"]
        recreated = repo.create_bucket(
            name="archive",
            owner_id=2,
            visibility=BucketVisibility.PRIVATE,
            created_at=datetime.now(tz=UTC),
        )
        assert recreated.id == 4
        assert recreated.owner_id == 2
    finally:
        reopened.close()
