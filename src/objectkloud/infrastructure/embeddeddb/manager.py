"""Lifecycle and transaction manager for the local EmbeddedDB engine."""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from embeddeddb import EmbeddedDB, Tree

from objectkloud.core.exceptions import ServiceUnavailableError
from objectkloud.core.logging import get_logger

logger = get_logger(__name__)


class EmbeddedDBManager:
    """Manages an EmbeddedDB instance lifecycle, health status, and safe transactions."""

    def __init__(self, db_path: Path) -> None:
        self._path = db_path.resolve()
        self._lock = threading.RLock()
        self._db: EmbeddedDB | None = None

    @property
    def path(self) -> Path:
        """Return the resolved filesystem directory used by this EmbeddedDB instance."""
        return self._path

    def open(self) -> EmbeddedDB:
        """Create the target directory if needed, open EmbeddedDB, and acquire its lock."""
        with self._lock:
            if self._db is not None and self._db.is_open:
                return self._db

            self._path.mkdir(parents=True, exist_ok=True)
            db = EmbeddedDB(self._path)
            try:
                db.open()
            except Exception as exc:
                self._db = None
                logger.error("Failed to open EmbeddedDB at %s: %s", self._path, exc)
                raise ServiceUnavailableError(
                    f"Failed to open EmbeddedDB at '{self._path}'."
                ) from exc

            self._db = db
            logger.info("Opened EmbeddedDB at %s", self._path)
            return db

    def close(self) -> None:
        """Flush and close the active EmbeddedDB handle, releasing its OS file lock."""
        with self._lock:
            if self._db is None:
                return
            try:
                if getattr(self._db, "is_open", False):
                    self._db.close()
                    logger.info("Closed EmbeddedDB at %s", self._path)
            finally:
                self._db = None

    @property
    def db(self) -> EmbeddedDB:
        """Return the active healthy EmbeddedDB handle, or raise ServiceUnavailableError."""
        with self._lock:
            if self._db is None or not self._db.is_open:
                raise ServiceUnavailableError("EmbeddedDB is not open.")
            if self._db.is_poisoned:
                raise ServiceUnavailableError("EmbeddedDB is in a poisoned state.")
            return self._db

    def is_healthy(self) -> bool:
        """Return True when EmbeddedDB is open and not poisoned."""
        with self._lock:
            return (
                self._db is not None and bool(self._db.is_open) and not bool(self._db.is_poisoned)
            )

    def status_label(self) -> str:
        """Return a concise readiness label describing the EmbeddedDB handle state."""
        with self._lock:
            if self._db is None or not self._db.is_open:
                return "closed"
            if self._db.is_poisoned:
                return "poisoned"
            return "ready"

    def has_tree(self, name: str) -> bool:
        """Return True if a named tree exists in the catalog."""
        return name in self.db.list_trees()

    def get_or_create_tree(self, name: str) -> Tree:
        """Open an existing named tree or create it if missing."""
        return self.db.get_or_create_tree(name)

    @contextmanager
    def transaction(self) -> Iterator[EmbeddedDB]:
        """Execute operations atomically, joining an active transaction if one exists."""
        db = self.db
        if getattr(db, "_active_transaction", None) is not None:
            yield db
            return

        with db.transaction():
            yield db
