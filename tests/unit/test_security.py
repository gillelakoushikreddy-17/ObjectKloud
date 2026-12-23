"""Unit tests for ScryptPasswordHasher and JWTTokenService."""

from __future__ import annotations

import pytest

from objectkloud.core.exceptions import AuthenticationError
from objectkloud.infrastructure.security import JWTTokenService, ScryptPasswordHasher


def test_scrypt_password_hasher_salts_and_verifies_in_constant_time() -> None:
    """Verify random salts produce distinct hashes and verify_password validates accurately."""
    hasher = ScryptPasswordHasher(n=1024, r=8, p=1)

    hash_a = hasher.hash_password("correct-horse-battery")
    hash_b = hasher.hash_password("correct-horse-battery")

    assert hash_a != hash_b
    assert hash_a.startswith("scrypt$1024$8$1$")
    assert hasher.verify_password("correct-horse-battery", hash_a) is True
    assert hasher.verify_password("wrong-password", hash_a) is False
    assert hasher.verify_password("correct-horse-battery", "invalid-format") is False

    hasher.verify_dummy("any-password")


def test_jwt_token_service_creates_and_verifies_tokens() -> None:
    """Verify HS256 JWT issuance, claims extraction, tamper rejection, and expiry."""
    service = JWTTokenService(
        secret_key="e5b8d6f1c4a298701e3b5d7f9a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6a8c",
        ttl_seconds=300,
    )
    token = service.create_access_token(user_id=7, username="koushik")
    claims = service.verify_access_token(token)

    assert claims.user_id == 7
    assert claims.username == "koushik"
    assert claims.expires_at - claims.issued_at == 300

    # Tampering with payload breaks HMAC verification.
    header, payload, signature = token.split(".")
    tampered = f"{header}.{payload[:-2]}AA.{signature}"
    with pytest.raises(AuthenticationError, match="Invalid authentication token"):
        service.verify_access_token(tampered)

    # Wrong signing secret fails verification.
    other_service = JWTTokenService(
        secret_key="ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
        ttl_seconds=300,
    )
    with pytest.raises(AuthenticationError, match="Invalid authentication token"):
        other_service.verify_access_token(token)


def test_jwt_token_service_rejects_expired_tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify expired JWT tokens are rejected."""
    import time

    now = 1_700_000_000.0
    monkeypatch.setattr(time, "time", lambda: now)

    service = JWTTokenService(
        secret_key="e5b8d6f1c4a298701e3b5d7f9a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6a8c",
        ttl_seconds=60,
    )
    token = service.create_access_token(user_id=1, username="koushik")

    # Advance clock past expiration.
    monkeypatch.setattr(time, "time", lambda: now + 61.0)
    with pytest.raises(AuthenticationError, match="expired"):
        service.verify_access_token(token)


def test_jwt_token_service_rejects_non_positive_user_id_and_bad_tv() -> None:
    """Verify malformed sub <= 0 and negative token_version claims are rejected."""
    service = JWTTokenService(
        secret_key="e5b8d6f1c4a298701e3b5d7f9a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6a8c",
        ttl_seconds=300,
    )
    bad_sub = service.create_access_token(user_id=0, username="zero")
    with pytest.raises(AuthenticationError, match="subject"):
        service.verify_access_token(bad_sub)

    bad_tv = service.create_access_token(user_id=1, username="neg", token_version=-1)
    with pytest.raises(AuthenticationError, match="version"):
        service.verify_access_token(bad_tv)
