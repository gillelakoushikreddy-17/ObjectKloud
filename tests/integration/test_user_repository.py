"""Integration tests for EmbeddedDBUserRepository persistence and atomic quotas."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import pytest

from objectcloud.core.exceptions import ConflictError, NotFoundError, QuotaExceededError
from objectcloud.infrastructure.embeddeddb import (
    EmbeddedDBManager,
    EmbeddedDBUserRepository,
)


def test_user_repository_creates_persists_and_prevents_duplicates(tmp_path: Path) -> None:
    """Verify users persist in the 'users' tree across DB reopen and reject duplicates."""
    db_dir = tmp_path / "users_db"
    manager = EmbeddedDBManager(db_dir)
    manager.open()
    try:
        repo = EmbeddedDBUserRepository(manager)
        created = repo.create_user(
            username="koushik",
            password_hash="scrypt$1024$8$1$salt$hash",
            quota_bytes=10_000,
            created_at=datetime.now(tz=UTC),
        )

        assert created.id == 1
        assert created.username == "koushik"
        assert created.used_bytes == 0
        assert repo.get_by_id(1) == created
        assert repo.get_by_username("koushik") == created
        assert "users" in manager.db.list_trees()

        with pytest.raises(ConflictError, match="already registered"):
            repo.create_user(
                username="koushik",
                password_hash="other",
                quota_bytes=10_000,
                created_at=datetime.now(tz=UTC),
            )
    finally:
        manager.close()

    reopened = EmbeddedDBManager(db_dir)
    reopened.open()
    try:
        repo = EmbeddedDBUserRepository(reopened)
        loaded = repo.get_by_username("koushik")
        assert loaded is not None
        assert loaded.id == 1
        assert loaded.quota_bytes == 10_000
    finally:
        reopened.close()


def test_user_repository_atomic_quota_prevents_concurrent_over_allocation(
    tmp_path: Path,
) -> None:
    """Verify concurrent quota reservations serialize safely without exceeding quota_bytes."""
    manager = EmbeddedDBManager(tmp_path / "quota_db")
    manager.open()
    try:
        repo = EmbeddedDBUserRepository(manager)
        user = repo.create_user(
            username="koushik",
            password_hash="scrypt$1024$8$1$salt$hash",
            quota_bytes=100,
            created_at=datetime.now(tz=UTC),
        )

        def try_allocate_40() -> bool:
            try:
                repo.adjust_used_bytes(user.id, 40)
                return True
            except QuotaExceededError:
                return False

        # 5 concurrent 40-byte allocations against 100-byte quota: at most 2 can succeed.
        with ThreadPoolExecutor(max_workers=5) as pool:
            results = list(pool.map(lambda _: try_allocate_40(), range(5)))

        assert results.count(True) == 2
        assert results.count(False) == 3

        final_user = repo.get_by_id(user.id)
        assert final_user is not None
        assert final_user.used_bytes == 80
        assert final_user.available_bytes == 20

        with pytest.raises(NotFoundError):
            repo.adjust_used_bytes(999, 10)
    finally:
        manager.close()
