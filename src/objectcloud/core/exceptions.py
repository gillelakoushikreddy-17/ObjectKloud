"""Framework-agnostic exception hierarchy for ObjectCloud."""

from __future__ import annotations

from typing import Any


class ObjectCloudError(Exception):
    """Base exception for all application-controlled errors in ObjectCloud."""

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


class ConfigurationError(ObjectCloudError):
    """Raised when application configuration is invalid or missing."""

    default_code = "configuration_error"


class ValidationError(ObjectCloudError):
    """Raised when domain or application input violates validation rules."""

    default_code = "validation_error"


class NotFoundError(ObjectCloudError):
    """Raised when a requested resource cannot be found."""

    default_code = "not_found"


class ConflictError(ObjectCloudError):
    """Raised when an operation conflicts with the current resource state."""

    default_code = "conflict"


class ServiceUnavailableError(ObjectCloudError):
    """Raised when the service or a required subsystem is not ready."""

    default_code = "service_unavailable"
