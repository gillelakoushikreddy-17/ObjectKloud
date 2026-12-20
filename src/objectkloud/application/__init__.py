"""Application layer package.

Coordinates use cases and application-level services using explicit ports and
dependency inversion without depending on HTTP transport details.
"""

from objectkloud.application.auth import (
    AuthResult,
    AuthService,
    PasswordHasher,
    TokenClaims,
    TokenService,
    UserRepository,
)
from objectkloud.application.buckets import BucketRepository, BucketService
from objectkloud.application.compaction import (
    CompactionResult,
    CompactionService,
    SegmentUsageReport,
    StorageStatsResult,
)
from objectkloud.application.health import (
    HealthService,
    LivenessResult,
    ReadinessResult,
    ReadinessState,
    SystemInfoResult,
)
from objectkloud.application.multipart import MultipartRepository, MultipartService
from objectkloud.application.objects import (
    DownloadStream,
    ObjectRepository,
    ObjectService,
    SegmentInfo,
    SegmentStorage,
    SegmentWriteReceipt,
    SegmentWriteSession,
)
from objectkloud.application.storage import (
    DatabaseHealthProbe,
    IdentifierIndex,
    SequenceAllocator,
)

__all__ = [
    "AuthResult",
    "AuthService",
    "BucketRepository",
    "BucketService",
    "CompactionResult",
    "CompactionService",
    "DatabaseHealthProbe",
    "DownloadStream",
    "HealthService",
    "IdentifierIndex",
    "LivenessResult",
    "MultipartRepository",
    "MultipartService",
    "ObjectRepository",
    "ObjectService",
    "PasswordHasher",
    "ReadinessResult",
    "ReadinessState",
    "SegmentInfo",
    "SegmentStorage",
    "SegmentUsageReport",
    "SegmentWriteReceipt",
    "SegmentWriteSession",
    "SequenceAllocator",
    "StorageStatsResult",
    "SystemInfoResult",
    "TokenClaims",
    "TokenService",
    "UserRepository",
]
