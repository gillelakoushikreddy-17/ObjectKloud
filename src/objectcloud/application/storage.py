"""Application-layer storage and persistence port definitions.

These Protocols define the contracts that infrastructure adapters (such as
EmbeddedDB) must satisfy without coupling application logic to storage internals.
"""

from __future__ import annotations

from typing import Protocol


class DatabaseHealthProbe(Protocol):
    """Port used by readiness checks to inspect persistence engine availability."""

    def is_healthy(self) -> bool:
        """Return True when the database handle is open and healthy."""
        ...

    def status_label(self) -> str:
        """Return a short human-readable status label (e.g., 'ready', 'closed')."""
        ...


class SequenceAllocator(Protocol):
    """Port for allocating strictly monotonic 64-bit integer IDs."""

    def next_id(self, sequence_name: str) -> int:
        """Atomically allocate and return the next integer ID for sequence_name."""
        ...

    def current_id(self, sequence_name: str) -> int:
        """Return the most recently allocated ID for sequence_name (0 if unused)."""
        ...


class IdentifierIndex(Protocol):
    """Port for collision-safe bidirectional mapping between string keys and int64 IDs."""

    def get_id(self, namespace: str, key: str) -> int | None:
        """Return the mapped 64-bit integer ID for (namespace, key), or None if absent."""
        ...

    def get_or_create_id(self, namespace: str, key: str) -> tuple[int, bool]:
        """Return (entity_id, created), allocating a new ID if (namespace, key) is new."""
        ...

    def delete(self, namespace: str, key: str) -> bool:
        """Remove (namespace, key) from the index. Returns True if it existed."""
        ...
