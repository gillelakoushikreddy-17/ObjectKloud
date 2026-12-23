"""Framework-agnostic exception hierarchy for ObjectKloud."""

from __future__ import annotations

from typing import Any


class ObjectKloudError(Exception):
    """Base exception for all application-controlled errors in ObjectKloud."""

    default_code: str = "internal_error"

    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code or self.default_code
        self.details = details


class ConfigurationError(ObjectKloudError):
    """Raised when application configuration is invalid or missing."""

    default_code = "configuration_error"


class ValidationError(ObjectKloudError):
    """Raised when domain or application input violates validation rules."""

    default_code = "validation_error"


class AuthenticationError(ObjectKloudError):
    """Raised when authentication credentials or tokens are missing, invalid, or expired."""

    default_code = "authentication_failed"


class AuthorizationError(ObjectKloudError):
    """Raised when an authenticated principal lacks permission or is inactive."""

    default_code = "forbidden"


class NotFoundError(ObjectKloudError):
    """Raised when a requested resource cannot be found."""

    default_code = "not_found"


class ConflictError(ObjectKloudError):
    """Raised when an operation conflicts with the current resource state."""

    default_code = "conflict"


class PayloadTooLargeError(ObjectKloudError):
    """Raised when an upload exceeds the configured maximum object size."""

    default_code = "payload_too_large"


class InvalidRangeError(ObjectKloudError):
    """Raised when an HTTP Range header is malformed or out of bounds."""

    default_code = "invalid_range"


class QuotaExceededError(ObjectKloudError):
    """Raised when an allocation would exceed a user's storage quota."""

    default_code = "quota_exceeded"


class RateLimitExceededError(ObjectKloudError):
    """Raised when a client exceeds the configured request rate limit."""

    default_code = "rate_limit_exceeded"


class ServiceUnavailableError(ObjectKloudError):
    """Raised when the service or a required subsystem is not ready."""

    default_code = "service_unavailable"
