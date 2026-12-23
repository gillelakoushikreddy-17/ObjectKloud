"""Centralized FastAPI exception handlers translating domain/app errors to HTTP JSON."""

from __future__ import annotations

from typing import Any, cast

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from objectkloud.core.exceptions import (
    AuthenticationError,
    AuthorizationError,
    ConfigurationError,
    ConflictError,
    InvalidRangeError,
    NotFoundError,
    ObjectKloudError,
    PayloadTooLargeError,
    QuotaExceededError,
    RateLimitExceededError,
    ServiceUnavailableError,
    ValidationError,
)
from objectkloud.core.logging import get_logger

logger = get_logger(__name__)

_EXCEPTION_STATUS_MAP: dict[type[ObjectKloudError], int] = {
    ValidationError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    AuthenticationError: status.HTTP_401_UNAUTHORIZED,
    AuthorizationError: status.HTTP_403_FORBIDDEN,
    NotFoundError: status.HTTP_404_NOT_FOUND,
    ConflictError: status.HTTP_409_CONFLICT,
    PayloadTooLargeError: status.HTTP_413_CONTENT_TOO_LARGE,
    InvalidRangeError: status.HTTP_416_RANGE_NOT_SATISFIABLE,
    QuotaExceededError: status.HTTP_507_INSUFFICIENT_STORAGE,
    RateLimitExceededError: status.HTTP_429_TOO_MANY_REQUESTS,
    ServiceUnavailableError: status.HTTP_503_SERVICE_UNAVAILABLE,
    ConfigurationError: status.HTTP_500_INTERNAL_SERVER_ERROR,
}


class ErrorDetail(BaseModel):
    """Structured error payload returned for all API failures."""

    code: str
    message: str
    details: dict[str, Any] | list[Any] | None = None


class ErrorResponse(BaseModel):
    """Top-level JSON error envelope."""

    error: ErrorDetail


def _build_error_response(
    *,
    status_code: int,
    code: str,
    message: str,
    details: dict[str, Any] | list[Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    payload = ErrorResponse(
        error=ErrorDetail(code=code, message=message, details=details),
    )
    return JSONResponse(
        status_code=status_code,
        content=payload.model_dump(exclude_none=True),
        headers=headers,
    )


def _resolve_status_code(exc: ObjectKloudError) -> int:
    for exc_type in type(exc).__mro__:
        if issubclass(exc_type, ObjectKloudError) and exc_type in _EXCEPTION_STATUS_MAP:
            return _EXCEPTION_STATUS_MAP[exc_type]
    return status.HTTP_500_INTERNAL_SERVER_ERROR


async def objectkloud_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Handle known ObjectKloud application/domain exceptions."""
    app_exc = cast(ObjectKloudError, exc)
    status_code = _resolve_status_code(app_exc)
    headers: dict[str, str] | None = None
    if status_code == status.HTTP_401_UNAUTHORIZED:
        headers = {"WWW-Authenticate": "Bearer"}
    elif (
        status_code == status.HTTP_416_RANGE_NOT_SATISFIABLE
        and app_exc.details is not None
        and "total_bytes" in app_exc.details
    ):
        headers = {"Content-Range": f"bytes */{app_exc.details['total_bytes']}"}
    elif (
        status_code == status.HTTP_429_TOO_MANY_REQUESTS
        and app_exc.details is not None
        and "retry_after_seconds" in app_exc.details
    ):
        headers = {"Retry-After": str(app_exc.details["retry_after_seconds"])}
    logger.warning(
        "Handled ObjectKloudError (%s) on %s %s: %s",
        app_exc.code,
        request.method,
        request.url.path,
        app_exc.message,
    )
    return _build_error_response(
        status_code=status_code,
        code=app_exc.code,
        message=app_exc.message,
        details=app_exc.details,
        headers=headers,
    )


async def request_validation_exception_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    """Handle FastAPI request validation errors with the standard error envelope."""
    validation_exc = cast(RequestValidationError, exc)
    logger.info(
        "Request validation failed on %s %s (%d errors)",
        request.method,
        request.url.path,
        len(validation_exc.errors()),
    )
    return _build_error_response(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        code="request_validation_error",
        message="Request validation failed.",
        details=list(validation_exc.errors()),
    )


async def http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Normalize FastAPI/Starlette HTTPException responses into the standard error envelope."""
    http_exc = cast(StarletteHTTPException, exc)
    logger.info(
        "HTTP exception %d on %s %s: %s",
        http_exc.status_code,
        request.method,
        request.url.path,
        http_exc.detail,
    )
    return _build_error_response(
        status_code=http_exc.status_code,
        code=f"http_{http_exc.status_code}",
        message=str(http_exc.detail),
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Log unexpected errors and return a safe 500 JSON response without leaking internals."""
    logger.exception(
        "Unhandled exception processing %s %s: %s",
        request.method,
        request.url.path,
        type(exc).__name__,
    )
    return _build_error_response(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        code="internal_server_error",
        message="An unexpected internal error occurred.",
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Attach all centralized exception handlers to the FastAPI application."""
    app.add_exception_handler(ObjectKloudError, objectkloud_exception_handler)
    app.add_exception_handler(RequestValidationError, request_validation_exception_handler)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)
