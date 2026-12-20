"""Domain layer package.

Contains pure business entities, value objects, and domain invariants with no
dependencies on web frameworks, databases, or external infrastructure.
"""

from objectkloud.domain.buckets import Bucket, BucketVisibility, validate_bucket_name
from objectkloud.domain.multipart import (
    MAX_PART_NUMBER,
    MIN_PART_NUMBER,
    CompletedPartSpec,
    MultipartPart,
    MultipartUpload,
    compute_multipart_etag,
    normalize_part_etag,
    validate_part_number,
)
from objectkloud.domain.objects import (
    MAX_OBJECT_KEY_BYTES,
    ObjectExtent,
    ObjectMetadata,
    parse_byte_range,
    validate_encryption_metadata,
    validate_object_key,
)
from objectkloud.domain.users import (
    MAX_PASSWORD_LENGTH,
    MIN_PASSWORD_LENGTH,
    User,
    validate_password_strength,
    validate_username,
)

__all__ = [
    "MAX_OBJECT_KEY_BYTES",
    "MAX_PART_NUMBER",
    "MAX_PASSWORD_LENGTH",
    "MIN_PART_NUMBER",
    "MIN_PASSWORD_LENGTH",
    "Bucket",
    "BucketVisibility",
    "CompletedPartSpec",
    "MultipartPart",
    "MultipartUpload",
    "ObjectExtent",
    "ObjectMetadata",
    "User",
    "compute_multipart_etag",
    "normalize_part_etag",
    "parse_byte_range",
    "validate_bucket_name",
    "validate_encryption_metadata",
    "validate_object_key",
    "validate_part_number",
    "validate_password_strength",
    "validate_username",
]
