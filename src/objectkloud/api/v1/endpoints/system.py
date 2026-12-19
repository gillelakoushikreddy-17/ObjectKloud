"""System metadata endpoints for API v1."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from objectkloud.api.dependencies import HealthServiceDep

router = APIRouter(prefix="/system", tags=["System"])


class SystemInfoResponse(BaseModel):
    """Non-sensitive operational metadata for API v1."""

    service: str
    version: str
    environment: str
    api_version: str


@router.get(
    "/info",
    response_model=SystemInfoResponse,
    summary="Service Metadata",
    description="Return non-sensitive service metadata for the v1 API.",
)
async def get_system_info(health_service: HealthServiceDep) -> SystemInfoResponse:
    """Return active service name, version, environment, and API version."""
    result = health_service.get_system_info(api_version="v1")
    return SystemInfoResponse(
        service=result.service,
        version=result.version,
        environment=result.environment,
        api_version=result.api_version,
    )
