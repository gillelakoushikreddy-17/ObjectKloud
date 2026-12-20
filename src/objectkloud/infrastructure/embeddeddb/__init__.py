"""EmbeddedDB infrastructure adapters."""

from objectkloud.infrastructure.embeddeddb.bucket_repository import (
    BUCKET_NAMESPACE,
    BUCKETS_TREE,
    OWNER_BUCKETS_TREE,
    EmbeddedDBBucketRepository,
)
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
from objectkloud.infrastructure.embeddeddb.multipart_repository import (
    BUCKET_UPLOADS_TREE,
    MULTIPART_NAMESPACE,
    MULTIPART_UPLOADS_TREE,
    EmbeddedDBMultipartRepository,
)
from objectkloud.infrastructure.embeddeddb.object_repository import (
    BUCKET_OBJECTS_TREE,
    OBJECT_NAMESPACE,
    OBJECTS_TREE,
    EmbeddedDBObjectRepository,
)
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
    "BUCKETS_TREE",
    "BUCKET_NAMESPACE",
    "BUCKET_OBJECTS_TREE",
    "BUCKET_UPLOADS_TREE",
    "MAX_INT64",
    "MIN_INT64",
    "MULTIPART_NAMESPACE",
    "MULTIPART_UPLOADS_TREE",
    "OBJECTS_TREE",
    "OBJECT_NAMESPACE",
    "OWNER_BUCKETS_TREE",
    "SEQUENCES_TREE",
    "STRING_TO_ID_TREE",
    "USERS_TREE",
    "USER_NAMESPACE",
    "EmbeddedDBBucketRepository",
    "EmbeddedDBIdentifierIndex",
    "EmbeddedDBManager",
    "EmbeddedDBMultipartRepository",
    "EmbeddedDBObjectRepository",
    "EmbeddedDBSequenceAllocator",
    "EmbeddedDBUserRepository",
    "bucket_key_for",
    "decode_json",
    "encode_json",
]
