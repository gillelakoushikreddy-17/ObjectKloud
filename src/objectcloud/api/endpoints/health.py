"""Liveness and readiness probe HTTP endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Response, status
from pydantic import BaseModel

from objectcloud.api.dependencies import HealthServiceDep

router = APIRouter(prefix="/health", tags=["Health"])


class LivenessResponse(BaseModel):
    """Response schema for the process liveness probe."""

    status: str
    service: str
    version: str


class ReadinessResponse(BaseModel):
    """Response schema for the application readiness probe."""

    status: str
    service: str
    version: str
    checks: dict[str, str]


@router.get(
    "/live",
    response_model=LivenessResponse,
    summary="Liveness Probe",
    description="Determine whether the ObjectCloud application process is alive.",
)
async def liveness_probe(health_service: HealthServiceDep) -> LivenessResponse:
    """Return HTTP 200 when the application process is responsive."""
    result = health_service.check_liveness()
    return LivenessResponse(
        status=result.status,
        service=result.service,
        version=result.version,
    )


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    responses={
        status.HTTP_200_OK: {"description": "Application is initialized and ready."},
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "description": "Application is not ready to accept requests.",
        },
    },
    summary="Readiness Probe",
    description=(
        "Determine whether application initialization has completed and it can accept requests."
    ),
)
async def readiness_probe(
    response: Response,
    health_service: HealthServiceDep,
) -> ReadinessResponse:
    """Return HTTP 200 when initialized and accepting traffic, or HTTP 503 otherwise."""
    result = health_service.check_readiness()
    response.status_code = (
        status.HTTP_200_OK if result.ready else status.HTTP_503_SERVICE_UNAVAILABLE
    )
    return ReadinessResponse(
        status=result.status,
        service=result.service,
        version=result.version,
        checks=result.checks,
    )
