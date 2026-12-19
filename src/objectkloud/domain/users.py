"""Domain entities and validation rules for ObjectKloud user accounts and quotas."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import datetime

from objectkloud.core.exceptions import QuotaExceededError, ValidationError

_USERNAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 128


def validate_username(username: str) -> str:
    """Normalize and validate an account username."""
    normalized = username.strip().lower()
    if not _USERNAME_PATTERN.fullmatch(normalized):
        raise ValidationError(
            "Username must be 3-32 characters, start with a letter or digit, "
            "and contain only lowercase letters, digits, '.', '_', or '-'."
        )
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
