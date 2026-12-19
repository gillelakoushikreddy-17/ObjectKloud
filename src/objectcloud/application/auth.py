"""Application-layer authentication, user registration, and quota ports/services."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

from objectcloud.core.exceptions import AuthenticationError, AuthorizationError
from objectcloud.domain.users import (
    User,
    validate_password_strength,
    validate_username,
)


class UserRepository(Protocol):
    """Port for persisting user accounts and atomically updating storage quotas."""

    def get_by_id(self, user_id: int) -> User | None:
        """Return a User by numeric ID, or None if not found."""
        ...

    def get_by_username(self, username: str) -> User | None:
        """Return a User by normalized username, or None if not found."""
        ...

    def create_user(
        self,
        *,
        username: str,
        password_hash: str,
        quota_bytes: int,
        created_at: datetime,
    ) -> User:
        """Persist a new unique User and return the created domain entity."""
        ...

    def adjust_used_bytes(self, user_id: int, delta_bytes: int) -> User:
        """Atomically reserve (>0) or release (<0) storage quota for user_id."""
        ...


class PasswordHasher(Protocol):
    """Port for salted, memory-hard password hashing and constant-time verification."""

    def hash_password(self, password: str) -> str:
        """Return a self-describing salted password hash string."""
        ...

    def verify_password(self, password: str, stored_hash: str) -> bool:
        """Verify plaintext password against stored_hash in constant time."""
        ...

    def verify_dummy(self, password: str) -> None:
        """Execute a constant-cost dummy check to resist username enumeration timing."""
        ...


@dataclass(frozen=True, slots=True)
class TokenClaims:
    """Verified claims extracted from a signed access token."""

    user_id: int
    username: str
    issued_at: int
    expires_at: int


class TokenService(Protocol):
    """Port for issuing and verifying stateless authentication tokens."""

    def create_access_token(self, *, user_id: int, username: str) -> str:
        """Issue a signed bearer token for the given user."""
        ...

    def verify_access_token(self, token: str) -> TokenClaims:
        """Validate token signature and expiration, returning TokenClaims."""
        ...


@dataclass(frozen=True, slots=True)
class AuthResult:
    """Result returned upon successful user authentication."""

    access_token: str
    token_type: str
    expires_in: int
    user: User


class AuthService:
    """Coordinates registration, login, and bearer token authentication."""

    def __init__(
        self,
        *,
        user_repo: UserRepository,
        password_hasher: PasswordHasher,
        token_service: TokenService,
        default_quota_bytes: int,
        token_ttl_seconds: int,
    ) -> None:
        self._user_repo = user_repo
        self._password_hasher = password_hasher
        self._token_service = token_service
        self._default_quota_bytes = default_quota_bytes
        self._token_ttl_seconds = token_ttl_seconds

    def register(self, *, username: str, password: str) -> User:
        """Validate credentials, hash password, and create a new user account."""
        clean_username = validate_username(username)
        validate_password_strength(password)

        password_hash = self._password_hasher.hash_password(password)
        return self._user_repo.create_user(
            username=clean_username,
            password_hash=password_hash,
            quota_bytes=self._default_quota_bytes,
            created_at=datetime.now(tz=UTC),
        )

    def login(self, *, username: str, password: str) -> AuthResult:
        """Verify credentials and issue a signed access token."""
        normalized_username = username.strip().lower()
        user = self._user_repo.get_by_username(normalized_username) if normalized_username else None

        if user is None:
            self._password_hasher.verify_dummy(password)
            raise AuthenticationError("Invalid username or password.")

        if not self._password_hasher.verify_password(password, user.password_hash):
            raise AuthenticationError("Invalid username or password.")

        if not user.is_active:
            raise AuthorizationError("User account is inactive.")

        token = self._token_service.create_access_token(
            user_id=user.id,
            username=user.username,
        )
        return AuthResult(
            access_token=token,
            token_type="bearer",
            expires_in=self._token_ttl_seconds,
            user=user,
        )

    def authenticate(self, token: str) -> User:
        """Verify an access token and return the corresponding active User."""
        claims = self._token_service.verify_access_token(token)
        user = self._user_repo.get_by_id(claims.user_id)
        if user is None:
            raise AuthenticationError("Invalid or expired authentication token.")
        if not user.is_active:
            raise AuthorizationError("User account is inactive.")
        return user
