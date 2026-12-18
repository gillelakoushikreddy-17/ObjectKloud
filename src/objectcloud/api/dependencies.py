"""Dependency injection providers for the API layer."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request

from objectcloud.application.health import HealthService, ReadinessState
from objectcloud.core.config import Settings
from objectcloud.core.exceptions import ConfigurationError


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


def get_health_service(
    settings: Annotated[Settings, Depends(get_app_settings)],
    readiness: Annotated[ReadinessState, Depends(get_readiness_state)],
) -> HealthService:
    """Construct the application HealthService using injected settings and readiness state."""
    return HealthService(
        app_name=settings.app_name,
        app_version=settings.app_version,
        environment=settings.app_env.value,
        readiness=readiness,
    )


SettingsDep = Annotated[Settings, Depends(get_app_settings)]
HealthServiceDep = Annotated[HealthService, Depends(get_health_service)]
