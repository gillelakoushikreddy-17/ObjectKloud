"""Infrastructure and persistence adapters package."""

from objectcloud.infrastructure.embeddeddb import (
    EmbeddedDBIdentifierIndex,
    EmbeddedDBManager,
    EmbeddedDBSequenceAllocator,
)

__all__ = [
    "EmbeddedDBIdentifierIndex",
    "EmbeddedDBManager",
    "EmbeddedDBSequenceAllocator",
]
