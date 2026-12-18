"""Unit tests for application-layer HealthService and ReadinessState."""

from __future__ import annotations

from objectcloud.application.health import HealthService, ReadinessState


class _StubDatabaseProbe:
    def __init__(self, *, healthy: bool, label: str) -> None:
        self._healthy = healthy
        self._label = label

    def is_healthy(self) -> bool:
        return self._healthy

    def status_label(self) -> str:
        return self._label


def test_readiness_state_lifecycle_transitions() -> None:
    """Verify initialization and shutdown transitions on ReadinessState."""
    state = ReadinessState()
    assert state.is_initialized is False
    assert state.is_shutting_down is False
    assert state.is_ready is False

    state.mark_initialized()
    assert state.is_initialized is True
    assert state.is_shutting_down is False
    assert state.is_ready is True

    state.mark_shutting_down()
    assert state.is_initialized is True
    assert state.is_shutting_down is True
    assert state.is_ready is False


def test_health_service_reports_liveness_readiness_and_system_info() -> None:
    """Verify HealthService returns accurate liveness, readiness, and metadata results."""
    state = ReadinessState()
    service = HealthService(
        app_name="ObjectCloud",
        app_version="0.1.0",
        environment="testing",
        readiness=state,
    )

    liveness = service.check_liveness()
    assert liveness.status == "alive"
    assert liveness.service == "ObjectCloud"
    assert liveness.version == "0.1.0"

    not_ready = service.check_readiness()
    assert not_ready.ready is False
    assert not_ready.status == "not_ready"
    assert not_ready.checks == {"application": "initializing"}

    state.mark_initialized()
    ready = service.check_readiness()
    assert ready.ready is True
    assert ready.status == "ready"
    assert ready.checks == {"application": "initialized"}

    state.mark_shutting_down()
    shutting_down = service.check_readiness()
    assert shutting_down.ready is False
    assert shutting_down.status == "not_ready"
    assert shutting_down.checks == {"application": "shutting_down"}

    info = service.get_system_info()
    assert info.service == "ObjectCloud"
    assert info.version == "0.1.0"
    assert info.environment == "testing"
    assert info.api_version == "v1"


def test_health_service_includes_database_probe_status() -> None:
    """Verify HealthService incorporates DatabaseHealthProbe into readiness."""
    state = ReadinessState(initialized=True)

    healthy_service = HealthService(
        app_name="ObjectCloud",
        app_version="0.1.0",
        environment="testing",
        readiness=state,
        database_probe=_StubDatabaseProbe(healthy=True, label="ready"),
    )
    ready_result = healthy_service.check_readiness()
    assert ready_result.ready is True
    assert ready_result.checks == {"application": "initialized", "database": "ready"}

    unhealthy_service = HealthService(
        app_name="ObjectCloud",
        app_version="0.1.0",
        environment="testing",
        readiness=state,
        database_probe=_StubDatabaseProbe(healthy=False, label="poisoned"),
    )
    unhealthy_result = unhealthy_service.check_readiness()
    assert unhealthy_result.ready is False
    assert unhealthy_result.status == "not_ready"
    assert unhealthy_result.checks == {"application": "initialized", "database": "poisoned"}
