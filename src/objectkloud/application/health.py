"""Application-level liveness, readiness, and system metadata services."""

from __future__ import annotations

import threading
from dataclasses import dataclass

from objectkloud.application.storage import DatabaseHealthProbe


@dataclass(frozen=True, slots=True)
class LivenessResult:
    """Result of an application process liveness check."""

    status: str
    service: str
    version: str


@dataclass(frozen=True, slots=True)
class ReadinessResult:
    """Result of an application readiness evaluation."""

    ready: bool
    status: str
    service: str
    version: str
    checks: dict[str, str]


@dataclass(frozen=True, slots=True)
class SystemInfoResult:
    """Operational metadata exposed by the versioned API."""

    service: str
    version: str
    environment: str
    api_version: str


class ReadinessState:
    """Thread-safe tracker for application initialization and shutdown state."""

    def __init__(self, *, initialized: bool = False) -> None:
        self._lock = threading.Lock()
        self._initialized = initialized
        self._shutting_down = False

    @property
    def is_initialized(self) -> bool:
        """Return whether core application initialization has completed."""
        with self._lock:
            return self._initialized

    @property
    def is_shutting_down(self) -> bool:
        """Return whether the application is currently shutting down."""
        with self._lock:
            return self._shutting_down

    @property
    def is_ready(self) -> bool:
        """Return whether the application is initialized and accepting traffic."""
        with self._lock:
            return self._initialized and not self._shutting_down

    def mark_initialized(self) -> None:
        """Mark application initialization as complete and ready for traffic."""
        with self._lock:
            self._initialized = True
            self._shutting_down = False

    def mark_shutting_down(self) -> None:
        """Mark the application as shutting down and no longer ready."""
        with self._lock:
            self._shutting_down = True


class HealthService:
    """Provides liveness, readiness, and system metadata without HTTP coupling."""

    def __init__(
        self,
        *,
        app_name: str,
        app_version: str,
        environment: str,
        readiness: ReadinessState,
        database_probe: DatabaseHealthProbe | None = None,
    ) -> None:
        self._app_name = app_name
        self._app_version = app_version
        self._environment = environment
        self._readiness = readiness
        self._database_probe = database_probe

    def check_liveness(self) -> LivenessResult:
        """Return process liveness status without performing storage or DB I/O."""
        return LivenessResult(
            status="alive",
            service=self._app_name,
            version=self._app_version,
        )

    def check_readiness(self) -> ReadinessResult:
        """Evaluate whether application initialization and persistence are ready."""
        if self._readiness.is_ready:
            app_check = "initialized"
        elif self._readiness.is_shutting_down:
            app_check = "shutting_down"
        else:
            app_check = "initializing"

        checks: dict[str, str] = {"application": app_check}
        db_ready = True
        if self._database_probe is not None:
            db_ready = self._database_probe.is_healthy()
            checks["database"] = self._database_probe.status_label()

        ready = self._readiness.is_ready and db_ready
        return ReadinessResult(
            ready=ready,
            status="ready" if ready else "not_ready",
            service=self._app_name,
            version=self._app_version,
            checks=checks,
        )

    def get_system_info(self, *, api_version: str = "v1") -> SystemInfoResult:
        """Return non-sensitive service metadata for the active API version."""
        return SystemInfoResult(
            service=self._app_name,
            version=self._app_version,
            environment=self._environment,
            api_version=api_version,
        )
