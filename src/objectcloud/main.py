"""FastAPI application factory and ASGI entrypoint for ObjectCloud."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager

from fastapi import FastAPI

from objectcloud.api.exception_handlers import register_exception_handlers
from objectcloud.api.router import register_routers
from objectcloud.application.health import ReadinessState
from objectcloud.core.config import Settings, get_settings
from objectcloud.core.logging import configure_logging, get_logger

logger = get_logger(__name__)


def _build_lifespan(
    settings: Settings,
    readiness: ReadinessState,
) -> Callable[[FastAPI], AbstractAsyncContextManager[None]]:
    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
        logger.info(
            "Starting %s v%s (env=%s)",
            settings.app_name,
            settings.app_version,
            settings.app_env.value,
        )
        readiness.mark_initialized()
        try:
            yield
        finally:
            readiness.mark_shutting_down()
            logger.info("Shutdown complete for %s", settings.app_name)

    return lifespan


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the ObjectCloud FastAPI application instance."""
    resolved_settings = settings or get_settings()
    configure_logging(
        level=resolved_settings.log_level,
        log_format=resolved_settings.log_format,
    )

    readiness = ReadinessState()

    application = FastAPI(
        title=f"{resolved_settings.app_name} API",
        description="S3-inspired, zero-knowledge object storage platform.",
        version=resolved_settings.app_version,
        debug=resolved_settings.debug,
        lifespan=_build_lifespan(resolved_settings, readiness),
    )

    application.state.settings = resolved_settings
    application.state.readiness = readiness

    register_exception_handlers(application)
    register_routers(application, resolved_settings)

    readiness.mark_initialized()
    return application


app = create_app()
