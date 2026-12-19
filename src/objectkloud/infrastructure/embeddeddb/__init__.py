"""EmbeddedDB infrastructure adapters."""

from objectkloud.infrastructure.embeddeddb.codec import (
    MAX_INT64,
    MIN_INT64,
    bucket_key_for,
    decode_json,
    encode_json,
)
from objectkloud.infrastructure.embeddeddb.index import (
    STRING_TO_ID_TREE,
    EmbeddedDBIdentifierIndex,
)
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager
from objectkloud.infrastructure.embeddeddb.sequences import (
    SEQUENCES_TREE,
    EmbeddedDBSequenceAllocator,
)
from objectkloud.infrastructure.embeddeddb.user_repository import (
    USER_NAMESPACE,
    USERS_TREE,
    EmbeddedDBUserRepository,
)

__all__ = [
    "MAX_INT64",
    "MIN_INT64",
    "SEQUENCES_TREE",
    "STRING_TO_ID_TREE",
    "USERS_TREE",
    "USER_NAMESPACE",
    "EmbeddedDBIdentifierIndex",
    "EmbeddedDBManager",
    "EmbeddedDBSequenceAllocator",
    "EmbeddedDBUserRepository",
    "bucket_key_for",
    "decode_json",
    "encode_json",
]
