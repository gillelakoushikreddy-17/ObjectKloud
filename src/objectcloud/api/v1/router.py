"""Central router registry for API v1 endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from objectcloud.api.v1.endpoints.system import router as system_router

api_v1_router = APIRouter()
api_v1_router.include_router(system_router)
