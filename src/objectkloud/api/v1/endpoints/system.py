"""System metadata endpoints for API v1."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from objectkloud.api.dependencies import AdminUserDep, HealthServiceDep, SettingsDep

router = APIRouter(prefix="/system", tags=["System"])


class SystemInfoResponse(BaseModel):
    """Non-sensitive operational metadata for API v1."""

    service: str
    version: str
    environment: str
    api_version: str


class AdminSystemStatusResponse(BaseModel):
    """Non-sensitive operational diagnostics visible to server administrators."""

    environment: str
    email_verification_enabled: bool
    smtp_configured: bool
    smtp_host: str
    smtp_port: int
    smtp_from_email: str
    auth_rate_limit_register: str
    auth_rate_limit_login: str
    trust_proxy_headers: bool
    max_upload_size_mb: int
    max_multipart_size_mb: int
    segment_max_size_mb: int
    compaction_min_dead_ratio: float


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


@router.get(
    "/status",
    response_model=AdminSystemStatusResponse,
    summary="Admin System Status",
    description="Return safe SMTP, rate-limit, and storage configuration status (admin only).",
)
async def get_admin_system_status(
    _admin: AdminUserDep,
    settings: SettingsDep,
) -> AdminSystemStatusResponse:
    """Expose non-secret operational settings exclusively to administrators."""
    return AdminSystemStatusResponse(
        environment=settings.app_env.value,
        email_verification_enabled=settings.require_email_verification,
        smtp_configured=bool(settings.smtp_host.strip()),
        smtp_host=settings.smtp_host.strip(),
        smtp_port=settings.smtp_port,
        smtp_from_email=settings.smtp_from_email,
        auth_rate_limit_register=(
            f"{settings.auth_rate_limit_register_max} / "
            f"{settings.auth_rate_limit_register_window_seconds}s"
        ),
        auth_rate_limit_login=(
            f"{settings.auth_rate_limit_login_max} / "
            f"{settings.auth_rate_limit_login_window_seconds}s"
        ),
        trust_proxy_headers=settings.trust_proxy_headers,
        max_upload_size_mb=settings.max_upload_size_mb,
        max_multipart_size_mb=settings.max_multipart_size_mb,
        segment_max_size_mb=settings.segment_max_size_mb,
        compaction_min_dead_ratio=settings.compaction_min_dead_ratio,
    )
