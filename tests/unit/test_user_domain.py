"""Unit tests for User domain model, validation rules, and quota arithmetic."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from objectcloud.core.exceptions import QuotaExceededError, ValidationError
from objectcloud.domain.users import (
    User,
    validate_password_strength,
    validate_username,
)


def test_validate_username_normalizes_and_rejects_invalid_formats() -> None:
    """Verify username normalization and strict allowed character checks."""
    assert validate_username("  Koushik_01 ") == "koushik_01"
    assert validate_username("alice.bob-2") == "alice.bob-2"

    for bad in ("", "ab", "_leading", "has space", "bad/slash", "a" * 33):
        with pytest.raises(ValidationError):
            validate_username(bad)


def test_validate_password_strength_bounds() -> None:
    """Verify minimum and maximum password length constraints."""
    validate_password_strength("strongpass123")

    with pytest.raises(ValidationError, match="at least 8"):
        validate_password_strength("short7")

    with pytest.raises(ValidationError, match="not exceed 128"):
        validate_password_strength("x" * 129)


def test_user_quota_allocation_and_release() -> None:
    """Verify User quota checks, allocation, release, and QuotaExceededError."""
    user = User(
        id=1,
        username="koushik",
        password_hash="scrypt$...",
        quota_bytes=1000,
        used_bytes=400,
        created_at=datetime.now(tz=UTC),
    )

    assert user.available_bytes == 600
    assert user.can_allocate(600) is True
    assert user.can_allocate(601) is False
    assert user.can_allocate(-1) is False

    allocated = user.with_adjusted_usage(250)
    assert allocated.used_bytes == 650
    assert allocated.available_bytes == 350

    released = allocated.with_adjusted_usage(-999)
    assert released.used_bytes == 0

    with pytest.raises(QuotaExceededError, match="Storage quota exceeded"):
        allocated.with_adjusted_usage(351)
