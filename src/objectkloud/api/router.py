"""Centralized API router registration."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from objectkloud.api.endpoints.health import router as health_router
from objectkloud.api.endpoints.web import WEB_DIR
from objectkloud.api.endpoints.web import router as web_router
from objectkloud.api.v1.router import api_v1_router
from objectkloud.core.config import Settings


def register_routers(app: FastAPI, settings: Settings) -> None:
    """Mount web UI, infrastructure probes, and versioned API routers onto the FastAPI app."""
    app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
    app.include_router(web_router)
    app.include_router(health_router)
    app.include_router(api_v1_router, prefix=settings.api_v1_prefix)
