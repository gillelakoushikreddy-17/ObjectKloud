"""FastAPI application factory and ASGI entrypoint for ObjectKloud."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from objectkloud.api.exception_handlers import register_exception_handlers
from objectkloud.api.router import register_routers
from objectkloud.application.auth import EmailSender
from objectkloud.application.health import ReadinessState
from objectkloud.core.config import AppEnvironment, Settings, get_settings
from objectkloud.core.logging import configure_logging, get_logger
from objectkloud.infrastructure.email import ConsoleEmailSender, SMTPEmailSender
from objectkloud.infrastructure.embeddeddb import EmbeddedDBManager
from objectkloud.infrastructure.security import SlidingWindowRateLimiter
from objectkloud.infrastructure.storage import LocalSegmentStorage

logger = get_logger(__name__)
_BYTES_PER_MB = 1024 * 1024


def _build_email_sender(settings: Settings) -> EmailSender:
    if settings.smtp_host.strip():
        return SMTPEmailSender(
            host=settings.smtp_host.strip(),
            port=settings.smtp_port,
            username=settings.smtp_username,
            password=settings.smtp_password,
            from_email=settings.smtp_from_email,
            use_tls=settings.smtp_use_tls,
        )
    return ConsoleEmailSender()


def _register_security_middleware(application: FastAPI, settings: Settings) -> None:
    if settings.cors_origin_list:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "Range", "X-ObjectKloud-Encryption"],
            expose_headers=[
                "ETag",
                "Content-Range",
                "Accept-Ranges",
                "X-ObjectKloud-Encryption",
                "Retry-After",
            ],
        )

    @application.middleware("http")
    async def security_headers_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        if settings.app_env is AppEnvironment.PRODUCTION:
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        return response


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
    rate_limiter = SlidingWindowRateLimiter()
    email_sender = _build_email_sender(resolved_settings)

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
    application.state.rate_limiter = rate_limiter
    application.state.email_sender = email_sender

    _register_security_middleware(application, resolved_settings)
    register_exception_handlers(application)
    register_routers(application, resolved_settings)

    return application


app = create_app()
