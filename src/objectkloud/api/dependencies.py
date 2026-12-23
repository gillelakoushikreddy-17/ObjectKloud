"""Dependency injection providers for the API layer."""

from __future__ import annotations

import json
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from objectkloud.application.auth import (
    AuthService,
    EmailSender,
    PasswordHasher,
    SessionRepository,
    TokenService,
    UserRepository,
)
from objectkloud.application.buckets import BucketRepository, BucketService
from objectkloud.application.compaction import CompactionService
from objectkloud.application.health import HealthService, ReadinessState
from objectkloud.application.multipart import MultipartRepository, MultipartService
from objectkloud.application.objects import ObjectRepository, ObjectService, SegmentStorage
from objectkloud.application.shares import ShareRepository, ShareService
from objectkloud.application.storage import DatabaseHealthProbe, IdentifierIndex, SequenceAllocator
from objectkloud.core.config import Settings
from objectkloud.core.exceptions import (
    AuthenticationError,
    AuthorizationError,
    ConfigurationError,
    ServiceUnavailableError,
    ValidationError,
)
from objectkloud.domain.objects import validate_encryption_metadata
from objectkloud.domain.users import User
from objectkloud.infrastructure.email import ConsoleEmailSender
from objectkloud.infrastructure.embeddeddb import (
    EmbeddedDBBucketRepository,
    EmbeddedDBIdentifierIndex,
    EmbeddedDBManager,
    EmbeddedDBMultipartRepository,
    EmbeddedDBObjectRepository,
    EmbeddedDBSequenceAllocator,
    EmbeddedDBSessionRepository,
    EmbeddedDBShareRepository,
    EmbeddedDBUserRepository,
)
from objectkloud.infrastructure.security import (
    JWTTokenService,
    ScryptPasswordHasher,
    SlidingWindowRateLimiter,
)
from objectkloud.infrastructure.storage import LocalSegmentStorage

_bearer_scheme = HTTPBearer(auto_error=False)
_BYTES_PER_MB = 1024 * 1024


def parse_content_length(raw_value: str | None) -> int | None:
    """Parse an optional HTTP Content-Length header or raise ValidationError."""
    if raw_value is None:
        return None
    try:
        return int(raw_value)
    except ValueError as exc:
        raise ValidationError("Invalid Content-Length header.") from exc


def parse_encryption_header(raw_value: str | None) -> dict[str, str] | None:
    """Parse optional X-ObjectKloud-Encryption JSON metadata enforcing zero-knowledge rules."""
    if raw_value is None or not raw_value.strip():
        return None
    try:
        decoded = json.loads(raw_value)
    except json.JSONDecodeError as exc:
        raise ValidationError("Invalid JSON in X-ObjectKloud-Encryption header.") from exc
    if not isinstance(decoded, dict):
        raise ValidationError("X-ObjectKloud-Encryption header must be a JSON object.")
    return validate_encryption_metadata(decoded)


def get_app_settings(request: Request) -> Settings:
    """Resolve the active application Settings from FastAPI app state."""
    settings = getattr(request.app.state, "settings", None)
    if not isinstance(settings, Settings):
        raise ConfigurationError("Application settings have not been initialized.")
    return settings


def get_readiness_state(request: Request) -> ReadinessState:
    """Resolve the application ReadinessState tracker from FastAPI app state."""
    readiness = getattr(request.app.state, "readiness", None)
    if not isinstance(readiness, ReadinessState):
        return ReadinessState(initialized=False)
    return readiness


def get_db_manager(request: Request) -> EmbeddedDBManager:
    """Resolve the application EmbeddedDBManager from FastAPI app state."""
    manager = getattr(request.app.state, "db_manager", None)
    if not isinstance(manager, EmbeddedDBManager):
        raise ServiceUnavailableError("Database manager has not been initialized.")
    return manager


def get_segment_storage(request: Request) -> SegmentStorage:
    """Resolve the application LocalSegmentStorage from FastAPI app state."""
    storage = getattr(request.app.state, "segment_storage", None)
    if not isinstance(storage, LocalSegmentStorage):
        raise ServiceUnavailableError("Segment storage has not been initialized.")
    return storage


def get_database_health_probe(request: Request) -> DatabaseHealthProbe | None:
    """Resolve an optional DatabaseHealthProbe from FastAPI app state."""
    manager = getattr(request.app.state, "db_manager", None)
    if isinstance(manager, EmbeddedDBManager):
        return manager
    return None


def get_sequence_allocator(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
) -> SequenceAllocator:
    """Provide a SequenceAllocator backed by the active EmbeddedDBManager."""
    return EmbeddedDBSequenceAllocator(db_manager)


def get_identifier_index(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    sequences: Annotated[SequenceAllocator, Depends(get_sequence_allocator)],
) -> IdentifierIndex:
    """Provide a collision-safe IdentifierIndex backed by EmbeddedDB."""
    seq_adapter = (
        sequences
        if isinstance(sequences, EmbeddedDBSequenceAllocator)
        else EmbeddedDBSequenceAllocator(db_manager)
    )
    return EmbeddedDBIdentifierIndex(db_manager, sequences=seq_adapter)


def get_user_repository(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    index: Annotated[IdentifierIndex, Depends(get_identifier_index)],
) -> UserRepository:
    """Provide a UserRepository backed by the 'users' EmbeddedDB tree."""
    idx_adapter = (
        index
        if isinstance(index, EmbeddedDBIdentifierIndex)
        else EmbeddedDBIdentifierIndex(db_manager)
    )
    return EmbeddedDBUserRepository(db_manager, index=idx_adapter)


def get_bucket_repository(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    index: Annotated[IdentifierIndex, Depends(get_identifier_index)],
) -> BucketRepository:
    """Provide a BucketRepository backed by the 'buckets' EmbeddedDB tree."""
    idx_adapter = (
        index
        if isinstance(index, EmbeddedDBIdentifierIndex)
        else EmbeddedDBIdentifierIndex(db_manager)
    )
    return EmbeddedDBBucketRepository(db_manager, index=idx_adapter)


def get_object_repository(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    index: Annotated[IdentifierIndex, Depends(get_identifier_index)],
    user_repo: Annotated[UserRepository, Depends(get_user_repository)],
    bucket_repo: Annotated[BucketRepository, Depends(get_bucket_repository)],
) -> ObjectRepository:
    """Provide an ObjectRepository backed by EmbeddedDB and accounting repositories."""
    idx_adapter = (
        index
        if isinstance(index, EmbeddedDBIdentifierIndex)
        else EmbeddedDBIdentifierIndex(db_manager)
    )
    user_adapter = (
        user_repo
        if isinstance(user_repo, EmbeddedDBUserRepository)
        else EmbeddedDBUserRepository(db_manager, index=idx_adapter)
    )
    bucket_adapter = (
        bucket_repo
        if isinstance(bucket_repo, EmbeddedDBBucketRepository)
        else EmbeddedDBBucketRepository(db_manager, index=idx_adapter)
    )
    return EmbeddedDBObjectRepository(
        db_manager,
        user_repo=user_adapter,
        bucket_repo=bucket_adapter,
        index=idx_adapter,
    )


def get_multipart_repository(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    index: Annotated[IdentifierIndex, Depends(get_identifier_index)],
    object_repo: Annotated[ObjectRepository, Depends(get_object_repository)],
) -> MultipartRepository:
    """Provide a MultipartRepository backed by EmbeddedDB."""
    idx_adapter = (
        index
        if isinstance(index, EmbeddedDBIdentifierIndex)
        else EmbeddedDBIdentifierIndex(db_manager)
    )
    if isinstance(object_repo, EmbeddedDBObjectRepository):
        obj_adapter = object_repo
    else:
        obj_adapter = EmbeddedDBObjectRepository(db_manager, index=idx_adapter)
    return EmbeddedDBMultipartRepository(
        db_manager,
        object_repo=obj_adapter,
        index=idx_adapter,
    )


def get_bucket_service(
    bucket_repo: Annotated[BucketRepository, Depends(get_bucket_repository)],
    multipart_repo: Annotated[MultipartRepository, Depends(get_multipart_repository)],
) -> BucketService:
    """Construct the application BucketService using injected repository ports."""
    return BucketService(
        bucket_repo=bucket_repo,
        active_upload_counter=lambda bucket_id: len(multipart_repo.list_by_bucket(bucket_id)),
    )


def get_object_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    bucket_repo: Annotated[BucketRepository, Depends(get_bucket_repository)],
    object_repo: Annotated[ObjectRepository, Depends(get_object_repository)],
    segment_storage: Annotated[SegmentStorage, Depends(get_segment_storage)],
) -> ObjectService:
    """Construct the application ObjectService using injected storage and metadata ports."""
    return ObjectService(
        bucket_repo=bucket_repo,
        object_repo=object_repo,
        segment_storage=segment_storage,
        max_upload_size_bytes=settings.max_upload_size_mb * _BYTES_PER_MB,
        stream_chunk_size_bytes=settings.stream_chunk_size_bytes,
    )


def get_multipart_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    bucket_repo: Annotated[BucketRepository, Depends(get_bucket_repository)],
    multipart_repo: Annotated[MultipartRepository, Depends(get_multipart_repository)],
    segment_storage: Annotated[SegmentStorage, Depends(get_segment_storage)],
) -> MultipartService:
    """Construct the application MultipartService using injected ports and settings."""
    return MultipartService(
        bucket_repo=bucket_repo,
        multipart_repo=multipart_repo,
        segment_storage=segment_storage,
        max_part_size_bytes=settings.max_multipart_part_size_mb * _BYTES_PER_MB,
        max_multipart_size_bytes=settings.max_multipart_size_mb * _BYTES_PER_MB,
    )


def get_compaction_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    object_repo: Annotated[ObjectRepository, Depends(get_object_repository)],
    multipart_repo: Annotated[MultipartRepository, Depends(get_multipart_repository)],
    segment_storage: Annotated[SegmentStorage, Depends(get_segment_storage)],
) -> CompactionService:
    """Construct the application CompactionService using injected ports and settings."""
    return CompactionService(
        object_repo=object_repo,
        multipart_repo=multipart_repo,
        segment_storage=segment_storage,
        min_dead_ratio=settings.compaction_min_dead_ratio,
        stream_chunk_size_bytes=settings.stream_chunk_size_bytes,
    )


def get_password_hasher() -> PasswordHasher:
    """Provide the salted scrypt PasswordHasher."""
    return ScryptPasswordHasher()


def get_token_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> TokenService:
    """Provide an HS256 JWTTokenService configured from active Settings."""
    return JWTTokenService(
        secret_key=settings.secret_key,
        ttl_seconds=settings.access_token_expire_minutes * 60,
    )


def get_email_sender(request: Request) -> EmailSender:
    """Resolve the active EmailSender from FastAPI app state."""
    sender = getattr(request.app.state, "email_sender", None)
    if sender is None:
        return ConsoleEmailSender()
    return sender  # type: ignore[no-any-return]


def get_rate_limiter(request: Request) -> SlidingWindowRateLimiter:
    """Resolve the active SlidingWindowRateLimiter from FastAPI app state."""
    limiter = getattr(request.app.state, "rate_limiter", None)
    if not isinstance(limiter, SlidingWindowRateLimiter):
        limiter = SlidingWindowRateLimiter()
        request.app.state.rate_limiter = limiter
    return limiter


def resolve_client_ip(request: Request, settings: Settings) -> str:
    """Return the caller IP, honoring X-Forwarded-For only behind a trusted proxy."""
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            first_hop = forwarded.split(",")[0].strip()
            if first_hop:
                return first_hop
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def get_session_repository(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    index: Annotated[IdentifierIndex, Depends(get_identifier_index)],
) -> SessionRepository:
    """Provide a SessionRepository backed by EmbeddedDB."""
    idx_adapter = (
        index
        if isinstance(index, EmbeddedDBIdentifierIndex)
        else EmbeddedDBIdentifierIndex(db_manager)
    )
    return EmbeddedDBSessionRepository(db_manager, index=idx_adapter)


def get_share_repository(
    db_manager: Annotated[EmbeddedDBManager, Depends(get_db_manager)],
    index: Annotated[IdentifierIndex, Depends(get_identifier_index)],
) -> ShareRepository:
    """Provide a ShareRepository backed by EmbeddedDB."""
    idx_adapter = (
        index
        if isinstance(index, EmbeddedDBIdentifierIndex)
        else EmbeddedDBIdentifierIndex(db_manager)
    )
    return EmbeddedDBShareRepository(db_manager, index=idx_adapter)


def get_share_service(
    share_repo: Annotated[ShareRepository, Depends(get_share_repository)],
    bucket_repo: Annotated[BucketRepository, Depends(get_bucket_repository)],
    object_service: Annotated[ObjectService, Depends(get_object_service)],
    password_hasher: Annotated[PasswordHasher, Depends(get_password_hasher)],
) -> ShareService:
    """Construct the application ShareService using injected ports."""
    return ShareService(
        share_repo=share_repo,
        bucket_repo=bucket_repo,
        object_service=object_service,
        password_hasher=password_hasher,
    )


def get_auth_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    user_repo: Annotated[UserRepository, Depends(get_user_repository)],
    session_repo: Annotated[SessionRepository, Depends(get_session_repository)],
    password_hasher: Annotated[PasswordHasher, Depends(get_password_hasher)],
    token_service: Annotated[TokenService, Depends(get_token_service)],
    email_sender: Annotated[EmailSender, Depends(get_email_sender)],
) -> AuthService:
    """Construct the application AuthService using injected ports and settings."""
    return AuthService(
        user_repo=user_repo,
        session_repo=session_repo,
        password_hasher=password_hasher,
        token_service=token_service,
        default_quota_bytes=settings.default_storage_quota_mb * _BYTES_PER_MB,
        token_ttl_seconds=settings.access_token_expire_minutes * 60,
        email_sender=email_sender,
        require_email_verification=settings.require_email_verification,
        verification_secret=settings.secret_key,
        verification_expire_minutes=settings.email_verification_expire_minutes,
        verification_resend_cooldown_seconds=settings.email_verification_resend_cooldown_seconds,
        verification_max_attempts=settings.email_verification_max_attempts,
    )


def get_current_user_and_session(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    auth_service: Annotated[AuthService, Depends(get_auth_service)],
) -> tuple[User, str]:
    """Authenticate an incoming Bearer JWT and return (User, session_id)."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise AuthenticationError("Authentication credentials were not provided.")
    return auth_service.authenticate_with_session(credentials.credentials)


def get_current_user(
    auth_pair: Annotated[tuple[User, str], Depends(get_current_user_and_session)],
) -> User:
    """Return the authenticated active User."""
    return auth_pair[0]


def is_admin_user(user: User, settings: Settings) -> bool:
    """Return True if user is listed in configured admin_usernames."""
    return user.username.lower() in settings.admin_username_set


def require_admin_user(
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> User:
    """Ensure the authenticated caller holds server administrator privileges."""
    if not is_admin_user(current_user, settings):
        raise AuthorizationError("Admin privileges are required for this operation.")
    return current_user


def get_health_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    readiness: Annotated[ReadinessState, Depends(get_readiness_state)],
    database_probe: Annotated[DatabaseHealthProbe | None, Depends(get_database_health_probe)],
) -> HealthService:
    """Construct the application HealthService using injected state and probes."""
    return HealthService(
        app_name=settings.app_name,
        app_version=settings.app_version,
        environment=settings.app_env.value,
        readiness=readiness,
        database_probe=database_probe,
    )


SettingsDep = Annotated[Settings, Depends(get_app_settings)]
HealthServiceDep = Annotated[HealthService, Depends(get_health_service)]
DatabaseManagerDep = Annotated[EmbeddedDBManager, Depends(get_db_manager)]
SegmentStorageDep = Annotated[SegmentStorage, Depends(get_segment_storage)]
SequenceAllocatorDep = Annotated[SequenceAllocator, Depends(get_sequence_allocator)]
IdentifierIndexDep = Annotated[IdentifierIndex, Depends(get_identifier_index)]
UserRepositoryDep = Annotated[UserRepository, Depends(get_user_repository)]
BucketRepositoryDep = Annotated[BucketRepository, Depends(get_bucket_repository)]
ObjectRepositoryDep = Annotated[ObjectRepository, Depends(get_object_repository)]
MultipartRepositoryDep = Annotated[MultipartRepository, Depends(get_multipart_repository)]
BucketServiceDep = Annotated[BucketService, Depends(get_bucket_service)]
ObjectServiceDep = Annotated[ObjectService, Depends(get_object_service)]
MultipartServiceDep = Annotated[MultipartService, Depends(get_multipart_service)]
CompactionServiceDep = Annotated[CompactionService, Depends(get_compaction_service)]
AuthServiceDep = Annotated[AuthService, Depends(get_auth_service)]
ShareRepositoryDep = Annotated[ShareRepository, Depends(get_share_repository)]
ShareServiceDep = Annotated[ShareService, Depends(get_share_service)]
RateLimiterDep = Annotated[SlidingWindowRateLimiter, Depends(get_rate_limiter)]
CurrentUserSessionDep = Annotated[tuple[User, str], Depends(get_current_user_and_session)]
CurrentUserDep = Annotated[User, Depends(get_current_user)]
AdminUserDep = Annotated[User, Depends(require_admin_user)]
