"""Integration tests for EmbeddedDBManager lifecycle, locking, and transactions."""

from __future__ import annotations

from pathlib import Path

import pytest

from objectkloud.core.exceptions import ServiceUnavailableError
from objectkloud.infrastructure.embeddeddb import EmbeddedDBManager


def test_manager_lifecycle_health_and_lock_exclusivity(tmp_path: Path) -> None:
    """Verify EmbeddedDBManager opens, locks exclusively, and releases lock on close."""
    db_dir = tmp_path / "db"
    manager = EmbeddedDBManager(db_dir)

    assert manager.is_healthy() is False
    assert manager.status_label() == "closed"
    with pytest.raises(ServiceUnavailableError, match="not open"):
        _ = manager.db

    db = manager.open()
    assert db.is_open is True
    assert manager.open() is db
    assert manager.is_healthy() is True
    assert manager.status_label() == "ready"

    # A second process/manager must not open the same locked directory simultaneously.
    competing_manager = EmbeddedDBManager(db_dir)
    with pytest.raises(ServiceUnavailableError, match="Failed to open EmbeddedDB"):
        competing_manager.open()

    manager.close()
    assert manager.is_healthy() is False
    assert manager.status_label() == "closed"

    # Once closed, the lock is released and another manager can open the directory.
    reopened = competing_manager.open()
    assert reopened.is_open is True
    competing_manager.close()


def test_manager_poisoned_state_blocks_access(tmp_path: Path) -> None:
    """Verify poisoned EmbeddedDB state is reported unhealthy and rejects access."""
    manager = EmbeddedDBManager(tmp_path / "poison_db")
    db = manager.open()
    try:
        db.is_poisoned = True
        assert manager.is_healthy() is False
        assert manager.status_label() == "poisoned"
        with pytest.raises(ServiceUnavailableError, match="poisoned"):
            _ = manager.db
    finally:
        manager.close()


def test_manager_transaction_commit_rollback_and_outer_reuse(tmp_path: Path) -> None:
    """Verify transaction() commits, rolls back on error, and safely joins outer tx."""
    manager = EmbeddedDBManager(tmp_path / "tx_db")
    manager.open()
    try:
        with manager.transaction():
            tree = manager.get_or_create_tree("items")
            tree.put(1, b"committed")
            # Joining an inner manager.transaction() must not raise nested-tx RuntimeError.
            with manager.transaction():
                tree.put(2, b"nested_joined")

        assert manager.db.open_tree("items").get(1) == b"committed"
        assert manager.db.open_tree("items").get(2) == b"nested_joined"

        with pytest.raises(RuntimeError, match="abort"), manager.transaction():
            manager.get_or_create_tree("items").put(3, b"rolled_back")
            raise RuntimeError("abort")

        assert manager.db.open_tree("items").get(3) is None
    finally:
        manager.close()
