"""Dependency injection providers for the API layer."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from objectkloud.application.auth import (
    AuthService,
    PasswordHasher,
    TokenService,
    UserRepository,
)
from objectkloud.application.buckets import BucketRepository, BucketService
from objectkloud.application.health import HealthService, ReadinessState
from objectkloud.application.objects import ObjectRepository, ObjectService, SegmentStorage
from objectkloud.application.storage import DatabaseHealthProbe, IdentifierIndex, SequenceAllocator
from objectkloud.core.config import Settings
from objectkloud.core.exceptions import (
    AuthenticationError,
    ConfigurationError,
    ServiceUnavailableError,
)
from objectkloud.domain.users import User
from objectkloud.infrastructure.embeddeddb import (
    EmbeddedDBBucketRepository,
    EmbeddedDBIdentifierIndex,
    EmbeddedDBManager,
    EmbeddedDBObjectRepository,
    EmbeddedDBSequenceAllocator,
    EmbeddedDBUserRepository,
)
from objectkloud.infrastructure.security import JWTTokenService, ScryptPasswordHasher
from objectkloud.infrastructure.storage import LocalSegmentStorage

_bearer_scheme = HTTPBearer(auto_error=False)
_BYTES_PER_MB = 1024 * 1024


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


def get_bucket_service(
    bucket_repo: Annotated[BucketRepository, Depends(get_bucket_repository)],
) -> BucketService:
    """Construct the application BucketService using injected repository port."""
    return BucketService(bucket_repo=bucket_repo)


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


def get_auth_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    user_repo: Annotated[UserRepository, Depends(get_user_repository)],
    password_hasher: Annotated[PasswordHasher, Depends(get_password_hasher)],
    token_service: Annotated[TokenService, Depends(get_token_service)],
) -> AuthService:
    """Construct the application AuthService using injected ports and settings."""
    return AuthService(
        user_repo=user_repo,
        password_hasher=password_hasher,
        token_service=token_service,
        default_quota_bytes=settings.default_storage_quota_mb * _BYTES_PER_MB,
        token_ttl_seconds=settings.access_token_expire_minutes * 60,
    )


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    auth_service: Annotated[AuthService, Depends(get_auth_service)],
) -> User:
    """Authenticate an incoming Bearer JWT and return the active User."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise AuthenticationError("Authentication credentials were not provided.")
    return auth_service.authenticate(credentials.credentials)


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
BucketServiceDep = Annotated[BucketService, Depends(get_bucket_service)]
ObjectServiceDep = Annotated[ObjectService, Depends(get_object_service)]
AuthServiceDep = Annotated[AuthService, Depends(get_auth_service)]
CurrentUserDep = Annotated[User, Depends(get_current_user)]
