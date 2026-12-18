"""Centralized API router registration."""

from __future__ import annotations

from fastapi import FastAPI

from objectcloud.api.endpoints.health import router as health_router
from objectcloud.api.v1.router import api_v1_router
from objectcloud.core.config import Settings


def register_routers(app: FastAPI, settings: Settings) -> None:
    """Mount infrastructure probes and versioned API routers onto the FastAPI app."""
    app.include_router(health_router)
    app.include_router(api_v1_router, prefix=settings.api_v1_prefix)
