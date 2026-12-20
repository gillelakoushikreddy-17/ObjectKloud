"""FastAPI application factory and ASGI entrypoint for ObjectKloud."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager

from fastapi import FastAPI

from objectkloud.api.exception_handlers import register_exception_handlers
from objectkloud.api.router import register_routers
from objectkloud.application.health import ReadinessState
from objectkloud.core.config import Settings, get_settings
from objectkloud.core.logging import configure_logging, get_logger
from objectkloud.infrastructure.embeddeddb import EmbeddedDBManager
from objectkloud.infrastructure.storage import LocalSegmentStorage

logger = get_logger(__name__)
_BYTES_PER_MB = 1024 * 1024


def _build_lifespan(
    settings: Settings,
    readiness: ReadinessState,
    db_manager: EmbeddedDBManager,
) -> Callable[[FastAPI], AbstractAsyncContextManager[None]]:
    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
        logger.info(
            "Starting %s v%s (env=%s)",
            settings.app_name,
            settings.app_version,
            settings.app_env.value,
        )
        try:
            settings.storage_path.mkdir(parents=True, exist_ok=True)
            db_manager.open()
            readiness.mark_initialized()
            yield
        except Exception as exc:
            logger.critical("Application startup failed: %s", exc, exc_info=True)
            raise
        finally:
            readiness.mark_shutting_down()
            db_manager.close()
            logger.info("Shutdown complete for %s", settings.app_name)

    return lifespan


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the ObjectKloud FastAPI application instance."""
    resolved_settings = settings or get_settings()
    configure_logging(
        level=resolved_settings.log_level,
        log_format=resolved_settings.log_format,
    )

    readiness = ReadinessState(initialized=False)
    db_manager = EmbeddedDBManager(resolved_settings.embeddeddb_path)
    segment_storage = LocalSegmentStorage(
        resolved_settings.storage_path,
        max_segment_size_bytes=resolved_settings.segment_max_size_mb * _BYTES_PER_MB,
    )

    application = FastAPI(
        title=f"{resolved_settings.app_name} API",
        description="S3-inspired, zero-knowledge object storage platform.",
        version=resolved_settings.app_version,
        debug=resolved_settings.debug,
        lifespan=_build_lifespan(resolved_settings, readiness, db_manager),
    )

    application.state.settings = resolved_settings
    application.state.readiness = readiness
    application.state.db_manager = db_manager
    application.state.segment_storage = segment_storage

    register_exception_handlers(application)
    register_routers(application, resolved_settings)

    return application


app = create_app()
