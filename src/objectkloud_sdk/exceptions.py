"""Client SDK exceptions for ObjectKloud HTTP and zero-knowledge cryptography."""

from __future__ import annotations

from typing import Any


class ObjectKloudSDKError(Exception):
    """Base exception raised by the ObjectKloud Python client SDK."""


class EncryptionError(ObjectKloudSDKError):
    """Raised when client-side key derivation or encryption fails."""


class DecryptionError(ObjectKloudSDKError):
    """Raised when ciphertext tampering, wrong key, or corrupt envelope is detected."""


class APIError(ObjectKloudSDKError):
    """Raised when the ObjectKloud server returns an HTTP error response."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        code: str = "api_error",
        details: Any = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.details = details
