"""Dependency injection providers for the API layer."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request

from objectcloud.application.health import HealthService, ReadinessState
from objectcloud.application.storage import DatabaseHealthProbe, IdentifierIndex, SequenceAllocator
from objectcloud.core.config import Settings
from objectcloud.core.exceptions import ConfigurationError, ServiceUnavailableError
from objectcloud.infrastructure.embeddeddb import (
    EmbeddedDBIdentifierIndex,
    EmbeddedDBManager,
    EmbeddedDBSequenceAllocator,
)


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
SequenceAllocatorDep = Annotated[SequenceAllocator, Depends(get_sequence_allocator)]
IdentifierIndexDep = Annotated[IdentifierIndex, Depends(get_identifier_index)]
