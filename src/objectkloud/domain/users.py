"""Domain entities and validation rules for ObjectKloud user accounts and quotas."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import datetime

from objectkloud.core.exceptions import QuotaExceededError, ValidationError

_USERNAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")
_EMAIL_PATTERN = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$")
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 128
MAX_EMAIL_LENGTH = 254


def validate_username(username: str) -> str:
    """Normalize and validate an account username."""
    normalized = username.strip().lower()
    if not _USERNAME_PATTERN.fullmatch(normalized):
        raise ValidationError(
            "Username must be 3-32 characters, start with a letter or digit, "
            "and contain only lowercase letters, digits, '.', '_', or '-'."
        )
    return normalized


def validate_email(email: str) -> str:
    """Normalize and validate a user email address."""
    normalized = email.strip().lower()
    if (
        not normalized
        or len(normalized) > MAX_EMAIL_LENGTH
        or not _EMAIL_PATTERN.fullmatch(normalized)
    ):
        raise ValidationError("Please provide a valid email address.")
    local_part, _, domain_part = normalized.partition("@")
    if len(local_part) > 64 or ".." in normalized or domain_part.startswith("-"):
        raise ValidationError("Please provide a valid email address.")
    return normalized


def validate_password_strength(password: str) -> None:
    """Validate password length constraints prior to cryptographic hashing."""
    if len(password) < MIN_PASSWORD_LENGTH:
        raise ValidationError(f"Password must be at least {MIN_PASSWORD_LENGTH} characters long.")
    if len(password) > MAX_PASSWORD_LENGTH:
        raise ValidationError(f"Password must not exceed {MAX_PASSWORD_LENGTH} characters.")


@dataclass(frozen=True, slots=True)
class User:
    """Pure domain model representing an ObjectKloud account and its storage quota."""

    id: int
    username: str
    password_hash: str
    quota_bytes: int
    used_bytes: int
    created_at: datetime
    is_active: bool = True
    email: str = ""
    email_verified: bool = True
    verification_code_hash: str | None = None
    verification_expires_at: datetime | None = None
    verification_attempts: int = 0
    verification_sent_at: datetime | None = None
    token_version: int = 0
    pending_email: str | None = None
    pending_email_code_hash: str | None = None
    pending_email_expires_at: datetime | None = None
    pending_email_attempts: int = 0
    totp_secret: str | None = None
    totp_enabled: bool = False

    @property
    def available_bytes(self) -> int:
        """Return remaining unused storage capacity in bytes."""
        return max(0, self.quota_bytes - self.used_bytes)

    def can_allocate(self, additional_bytes: int) -> bool:
        """Return True if additional_bytes fits within remaining quota."""
        if additional_bytes < 0:
            return False
        return (self.used_bytes + additional_bytes) <= self.quota_bytes

    def with_adjusted_usage(self, delta_bytes: int) -> User:
        """Return an updated User after reserving or releasing delta_bytes."""
        if delta_bytes > 0 and not self.can_allocate(delta_bytes):
            raise QuotaExceededError(
                "Storage quota exceeded.",
                details={
                    "quota_bytes": self.quota_bytes,
                    "used_bytes": self.used_bytes,
                    "requested_bytes": delta_bytes,
                },
            )
        new_used = max(0, self.used_bytes + delta_bytes)
        return replace(self, used_bytes=new_used)


@dataclass(frozen=True, slots=True)
class UserSession:
    """Active device/browser login session tracked in EmbeddedDB."""

    id: int
    session_id: str
    user_id: int
    device_label: str
    ip_address: str
    created_at: datetime
    last_seen_at: datetime
    revoked_at: datetime | None = None

    @property
    def is_active(self) -> bool:
        """Return True while this session has not been explicitly revoked."""
        return self.revoked_at is None
