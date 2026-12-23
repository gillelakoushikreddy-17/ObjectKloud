"""Central router registry for API v1 endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from objectkloud.api.v1.endpoints.auth import router as auth_router
from objectkloud.api.v1.endpoints.buckets import router as buckets_router
from objectkloud.api.v1.endpoints.multipart import router as multipart_router
from objectkloud.api.v1.endpoints.objects import router as objects_router
from objectkloud.api.v1.endpoints.shares import router as shares_router
from objectkloud.api.v1.endpoints.storage import router as storage_router
from objectkloud.api.v1.endpoints.system import router as system_router

api_v1_router = APIRouter()
api_v1_router.include_router(auth_router)
api_v1_router.include_router(buckets_router)
api_v1_router.include_router(multipart_router)
api_v1_router.include_router(objects_router)
api_v1_router.include_router(shares_router)
api_v1_router.include_router(storage_router)
api_v1_router.include_router(system_router)
