"""EmbeddedDB infrastructure adapters."""

from objectcloud.infrastructure.embeddeddb.codec import (
    MAX_INT64,
    MIN_INT64,
    bucket_key_for,
    decode_json,
    encode_json,
)
from objectcloud.infrastructure.embeddeddb.index import (
    STRING_TO_ID_TREE,
    EmbeddedDBIdentifierIndex,
)
from objectcloud.infrastructure.embeddeddb.manager import EmbeddedDBManager
from objectcloud.infrastructure.embeddeddb.sequences import (
    SEQUENCES_TREE,
    EmbeddedDBSequenceAllocator,
)

__all__ = [
    "MAX_INT64",
    "MIN_INT64",
    "SEQUENCES_TREE",
    "STRING_TO_ID_TREE",
    "EmbeddedDBIdentifierIndex",
    "EmbeddedDBManager",
    "EmbeddedDBSequenceAllocator",
    "bucket_key_for",
    "decode_json",
    "encode_json",
]
