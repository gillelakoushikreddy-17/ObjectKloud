"""Application-layer authentication, user registration, and quota ports/services."""

from __future__ import annotations

import hashlib
import hmac
import math
import secrets
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Protocol

from objectkloud.core.exceptions import (
    AuthenticationError,
    AuthorizationError,
    ConflictError,
    RateLimitExceededError,
    ServiceUnavailableError,
    ValidationError,
)
from objectkloud.domain.totp import (
    build_otpauth_uri,
    generate_totp_secret,
    verify_totp_code,
)
from objectkloud.domain.users import (
    User,
    UserSession,
    validate_email,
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

    def get_by_email(self, email: str) -> User | None:
        """Return a User by normalized email address, or None if not found."""
        ...

    def create_user(
        self,
        *,
        username: str,
        password_hash: str,
        quota_bytes: int,
        created_at: datetime,
        email: str = "",
        email_verified: bool = True,
        verification_code_hash: str | None = None,
        verification_expires_at: datetime | None = None,
        verification_attempts: int = 0,
        verification_sent_at: datetime | None = None,
    ) -> User:
        """Persist a new unique User and return the created domain entity."""
        ...

    def update_user(self, user: User) -> User:
        """Persist updates to an existing User record inside a transaction."""
        ...

    def swap_user_email(self, *, user_id: int, new_email: str, updated_user: User) -> User:
        """Atomically release old email index, reserve new_email, and update user."""
        ...

    def delete_user(self, user_id: int) -> None:
        """Atomically delete a User account and release username/email indexes."""
        ...

    def adjust_used_bytes(self, user_id: int, delta_bytes: int) -> User:
        """Atomically reserve (>0) or release (<0) storage quota for user_id."""
        ...


class SessionRepository(Protocol):
    """Port for tracking and revoking per-device user login sessions."""

    def get_by_session_id(self, session_id: str) -> UserSession | None:
        """Load session by external session_id."""
        ...

    def create_session(
        self,
        *,
        session_id: str,
        user_id: int,
        device_label: str,
        ip_address: str,
        timestamp: datetime,
    ) -> UserSession:
        """Persist a new active session."""
        ...

    def list_by_user(self, user_id: int) -> list[UserSession]:
        """Return all active sessions for user_id."""
        ...

    def revoke_session(self, *, session_id: str, user_id: int, revoked_at: datetime) -> UserSession:
        """Revoke one session belonging to user_id."""
        ...

    def revoke_all_for_user(self, *, user_id: int, revoked_at: datetime) -> int:
        """Revoke all active sessions for user_id."""
        ...

    def touch_session(self, *, session_id: str, timestamp: datetime) -> None:
        """Update last_seen_at for an active session."""
        ...

    def delete_all_for_user(self, user_id: int) -> int:
        """Permanently delete all session records belonging to user_id."""
        ...


class EmailSender(Protocol):
    """Port for delivering transactional verification emails."""

    def send_verification_email(
        self,
        *,
        to_email: str,
        username: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        """Send a 6-digit email verification code to to_email."""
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
    token_version: int = 0
    session_id: str = ""


class TokenService(Protocol):
    """Port for issuing and verifying stateless authentication tokens."""

    def create_access_token(
        self,
        *,
        user_id: int,
        username: str,
        token_version: int = 0,
        session_id: str = "",
    ) -> str:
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
        email_sender: EmailSender | None = None,
        require_email_verification: bool = False,
        verification_secret: str = "",
        verification_expire_minutes: int = 15,
        verification_resend_cooldown_seconds: int = 60,
        verification_max_attempts: int = 5,
        session_repo: SessionRepository | None = None,
    ) -> None:
        self._user_repo = user_repo
        self._password_hasher = password_hasher
        self._token_service = token_service
        self._default_quota_bytes = default_quota_bytes
        self._token_ttl_seconds = token_ttl_seconds
        self._email_sender = email_sender
        self._require_email_verification = require_email_verification
        self._verification_secret = verification_secret or "objectkloud-otp-default"
        self._verification_expire_minutes = verification_expire_minutes
        self._verification_resend_cooldown_seconds = verification_resend_cooldown_seconds
        self._verification_max_attempts = verification_max_attempts
        self._session_repo = session_repo

    def _hash_verification_code(self, email: str, code: str) -> str:
        message = f"{email.strip().lower()}:{code}".encode()
        return hmac.new(
            self._verification_secret.encode("utf-8"),
            message,
            hashlib.sha256,
        ).hexdigest()

    @staticmethod
    def _generate_verification_code() -> str:
        return f"{secrets.randbelow(1_000_000):06d}"

    def _deliver_code(self, *, to_email: str, username: str, code: str) -> None:
        if self._email_sender is None:
            raise ServiceUnavailableError("Email delivery service is not configured.")
        try:
            self._email_sender.send_verification_email(
                to_email=to_email,
                username=username,
                code=code,
                expires_minutes=self._verification_expire_minutes,
            )
        except Exception as exc:
            raise ServiceUnavailableError(
                "Could not send verification email right now. Please try resending shortly."
            ) from exc

    def register(self, *, username: str, password: str, email: str = "") -> User:
        """Validate credentials, hash password, create user, and send OTP if required."""
        clean_username = validate_username(username)
        validate_password_strength(password)
        clean_email = (
            validate_email(email) if (self._require_email_verification or email.strip()) else ""
        )

        now = datetime.now(tz=UTC)

        # If the user previously started signup but never verified their email,
        # let them resume verification seamlessly (only if email + password match
        # so attackers cannot hijack or overwrite a pending account).
        existing = self._user_repo.get_by_username(clean_username)
        if existing is not None:
            if existing.email_verified or not self._require_email_verification:
                raise ConflictError(f"Username '{clean_username}' is already registered.")
            if existing.email == clean_email and self._password_hasher.verify_password(
                password, existing.password_hash
            ):
                cooldown_elapsed = (
                    existing.verification_sent_at is None
                    or (now - existing.verification_sent_at).total_seconds()
                    >= self._verification_resend_cooldown_seconds
                )
                if cooldown_elapsed and clean_email:
                    fresh_code = self._generate_verification_code()
                    refreshed = replace(
                        existing,
                        verification_code_hash=self._hash_verification_code(
                            clean_email, fresh_code
                        ),
                        verification_expires_at=now
                        + timedelta(minutes=self._verification_expire_minutes),
                        verification_attempts=0,
                        verification_sent_at=now,
                    )
                    updated = self._user_repo.update_user(refreshed)
                    self._deliver_code(
                        to_email=clean_email,
                        username=clean_username,
                        code=fresh_code,
                    )
                    return updated
                return existing
            raise ConflictError(
                f"Username '{clean_username}' is already pending email verification. "
                "Sign in with your original email and password to finish verifying.",
                code="account_unverified",
            )

        email_verified = not self._require_email_verification
        code: str | None = None
        code_hash: str | None = None
        expires_at: datetime | None = None
        sent_at: datetime | None = None

        if self._require_email_verification:
            code = self._generate_verification_code()
            code_hash = self._hash_verification_code(clean_email, code)
            expires_at = now + timedelta(minutes=self._verification_expire_minutes)
            sent_at = now

        password_hash = self._password_hasher.hash_password(password)
        user = self._user_repo.create_user(
            username=clean_username,
            password_hash=password_hash,
            quota_bytes=self._default_quota_bytes,
            created_at=now,
            email=clean_email,
            email_verified=email_verified,
            verification_code_hash=code_hash,
            verification_expires_at=expires_at,
            verification_attempts=0,
            verification_sent_at=sent_at,
        )

        if code is not None and clean_email:
            self._deliver_code(to_email=clean_email, username=clean_username, code=code)

        return user

    def verify_email(self, *, email: str, code: str) -> User:
        """Verify a 6-digit email OTP code with expiry and max-attempt enforcement."""
        clean_email = validate_email(email)
        clean_code = code.strip()
        if len(clean_code) != 6 or not clean_code.isdigit():
            raise ValidationError("Verification code must be exactly 6 digits.")

        user = self._user_repo.get_by_email(clean_email)
        if user is None:
            raise ValidationError("Invalid or expired verification code.")

        if user.email_verified:
            return user

        if user.verification_attempts >= self._verification_max_attempts:
            raise ValidationError(
                "Too many incorrect attempts. Please request a new verification code."
            )

        now = datetime.now(tz=UTC)
        if (
            user.verification_code_hash is None
            or user.verification_expires_at is None
            or user.verification_expires_at < now
        ):
            raise ValidationError("Verification code has expired. Please request a new code.")

        expected_hash = self._hash_verification_code(clean_email, clean_code)
        if not hmac.compare_digest(expected_hash, user.verification_code_hash):
            failed_user = replace(
                user,
                verification_attempts=user.verification_attempts + 1,
            )
            self._user_repo.update_user(failed_user)
            remaining = max(
                0,
                self._verification_max_attempts - failed_user.verification_attempts,
            )
            raise ValidationError(
                "Invalid verification code.",
                details={"attempts_remaining": remaining},
            )

        verified_user = replace(
            user,
            email_verified=True,
            verification_code_hash=None,
            verification_expires_at=None,
            verification_attempts=0,
        )
        return self._user_repo.update_user(verified_user)

    def resend_verification(self, *, email: str) -> None:
        """Issue and email a fresh 6-digit OTP if the account exists and is unverified."""
        clean_email = validate_email(email)
        user = self._user_repo.get_by_email(clean_email)
        if user is None or user.email_verified:
            return

        now = datetime.now(tz=UTC)
        if user.verification_sent_at is not None and self._verification_resend_cooldown_seconds > 0:
            elapsed = (now - user.verification_sent_at).total_seconds()
            if elapsed < self._verification_resend_cooldown_seconds:
                retry_after = max(
                    1,
                    math.ceil(self._verification_resend_cooldown_seconds - elapsed),
                )
                raise RateLimitExceededError(
                    f"Please wait {retry_after}s before requesting another code.",
                    details={"retry_after_seconds": retry_after},
                )

        code = self._generate_verification_code()
        updated = replace(
            user,
            verification_code_hash=self._hash_verification_code(clean_email, code),
            verification_expires_at=now + timedelta(minutes=self._verification_expire_minutes),
            verification_attempts=0,
            verification_sent_at=now,
        )
        self._user_repo.update_user(updated)
        self._deliver_code(to_email=clean_email, username=user.username, code=code)

    def login(
        self,
        *,
        username: str,
        password: str,
        totp_code: str = "",
        device_label: str = "Web Browser",
        ip_address: str = "unknown",
    ) -> AuthResult:
        """Verify credentials (+ optional TOTP 2FA) and issue a session-bound JWT."""
        identifier = username.strip().lower()
        if not identifier:
            user = None
        elif "@" in identifier:
            user = self._user_repo.get_by_email(identifier)
        else:
            user = self._user_repo.get_by_username(identifier)

        if user is None:
            self._password_hasher.verify_dummy(password)
            raise AuthenticationError("Invalid username or password.")

        if not self._password_hasher.verify_password(password, user.password_hash):
            raise AuthenticationError("Invalid username or password.")

        if not user.is_active:
            raise AuthorizationError("User account is inactive.")

        if self._require_email_verification and not user.email_verified:
            raise AuthorizationError(
                "Please verify your email address before signing in.",
                code="email_not_verified",
                details={"email": user.email},
            )

        if user.totp_enabled and user.totp_secret:
            if not totp_code.strip():
                raise AuthenticationError(
                    "Two-factor authentication code required.",
                    code="totp_required",
                )
            if not verify_totp_code(user.totp_secret, totp_code):
                raise AuthenticationError("Invalid two-factor authentication code.")

        session_id = ""
        if self._session_repo is not None:
            session_id = secrets.token_urlsafe(16)
            self._session_repo.create_session(
                session_id=session_id,
                user_id=user.id,
                device_label=device_label,
                ip_address=ip_address,
                timestamp=datetime.now(tz=UTC),
            )

        token = self._token_service.create_access_token(
            user_id=user.id,
            username=user.username,
            token_version=user.token_version,
            session_id=session_id,
        )
        return AuthResult(
            access_token=token,
            token_type="bearer",
            expires_in=self._token_ttl_seconds,
            user=user,
        )

    def authenticate_with_session(self, token: str) -> tuple[User, str]:
        """Verify JWT, token_version, and active session status; return (user, session_id)."""
        claims = self._token_service.verify_access_token(token)
        user = self._user_repo.get_by_id(claims.user_id)
        if user is None:
            raise AuthenticationError("Invalid or expired authentication token.")
        if not user.is_active:
            raise AuthorizationError("User account is inactive.")
        if claims.token_version != user.token_version:
            raise AuthenticationError("Session expired. Please sign in again.")
        if claims.session_id and self._session_repo is not None:
            sess = self._session_repo.get_by_session_id(claims.session_id)
            if sess is None or sess.user_id != user.id or not sess.is_active:
                raise AuthenticationError("This session has been revoked. Please sign in again.")
            now = datetime.now(tz=UTC)
            if (now - sess.last_seen_at).total_seconds() >= 60:
                self._session_repo.touch_session(session_id=sess.session_id, timestamp=now)
        return user, claims.session_id

    def authenticate(self, token: str) -> User:
        """Verify an access token and return the corresponding active User."""
        user, _ = self.authenticate_with_session(token)
        return user

    def list_sessions(self, *, user_id: int) -> list[UserSession]:
        """Return active login sessions for user_id."""
        if self._session_repo is None:
            return []
        return self._session_repo.list_by_user(user_id)

    def revoke_session(self, *, session_id: str, user_id: int) -> None:
        """Revoke a single device session owned by user_id."""
        if self._session_repo is None:
            return
        self._session_repo.revoke_session(
            session_id=session_id,
            user_id=user_id,
            revoked_at=datetime.now(tz=UTC),
        )

    def logout_all_sessions(self, *, user_id: int) -> int:
        """Revoke all active sessions and bump token_version for immediate global logout."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        self._user_repo.update_user(replace(user, token_version=user.token_version + 1))
        if self._session_repo is None:
            return 0
        return self._session_repo.revoke_all_for_user(
            user_id=user_id,
            revoked_at=datetime.now(tz=UTC),
        )

    def request_email_change(self, *, user_id: int, new_email: str, password: str) -> None:
        """Verify password, validate new unique email, and send 6-digit OTP to new_email."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        if not self._password_hasher.verify_password(password, user.password_hash):
            raise AuthenticationError("Password is incorrect.")
        clean_email = validate_email(new_email)
        if clean_email == user.email:
            raise ValidationError("New email matches your current email address.")
        existing = self._user_repo.get_by_email(clean_email)
        if existing is not None and existing.id != user.id:
            raise ConflictError(f"Email '{clean_email}' is already registered.")
        code = self._generate_verification_code()
        now = datetime.now(tz=UTC)
        updated = replace(
            user,
            pending_email=clean_email,
            pending_email_code_hash=self._hash_verification_code(clean_email, code),
            pending_email_expires_at=now + timedelta(minutes=self._verification_expire_minutes),
            pending_email_attempts=0,
        )
        self._user_repo.update_user(updated)
        self._deliver_code(to_email=clean_email, username=user.username, code=code)

    def confirm_email_change(self, *, user_id: int, code: str) -> User:
        """Confirm OTP sent to pending_email and atomically swap email index."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        if not user.pending_email or not user.pending_email_code_hash:
            raise ValidationError("No pending email change request found.")
        clean_code = code.strip()
        if len(clean_code) != 6 or not clean_code.isdigit():
            raise ValidationError("Verification code must be exactly 6 digits.")
        if user.pending_email_attempts >= self._verification_max_attempts:
            raise ValidationError("Too many incorrect attempts. Request a new code.")
        now = datetime.now(tz=UTC)
        if user.pending_email_expires_at is None or user.pending_email_expires_at < now:
            raise ValidationError("Verification code has expired. Request a new code.")
        expected = self._hash_verification_code(user.pending_email, clean_code)
        if not hmac.compare_digest(expected, user.pending_email_code_hash):
            self._user_repo.update_user(
                replace(user, pending_email_attempts=user.pending_email_attempts + 1)
            )
            raise ValidationError("Invalid verification code.")
        swapped = replace(
            user,
            email=user.pending_email,
            email_verified=True,
            pending_email=None,
            pending_email_code_hash=None,
            pending_email_expires_at=None,
            pending_email_attempts=0,
        )
        return self._user_repo.swap_user_email(
            user_id=user.id,
            new_email=swapped.email,
            updated_user=swapped,
        )

    def setup_totp(self, *, user_id: int) -> tuple[str, str]:
        """Generate a new TOTP secret (disabled until verified) and return (secret, otpauth_uri)."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        secret = generate_totp_secret()
        self._user_repo.update_user(replace(user, totp_secret=secret, totp_enabled=False))
        uri = build_otpauth_uri(secret=secret, account_name=user.email or user.username)
        return secret, uri

    def enable_totp(self, *, user_id: int, code: str) -> User:
        """Verify live 6-digit TOTP code and activate 2FA on user account."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        if not user.totp_secret:
            raise ValidationError("Run 2FA setup first before enabling.")
        if not verify_totp_code(user.totp_secret, code):
            raise ValidationError("Invalid 6-digit authenticator code.")
        return self._user_repo.update_user(replace(user, totp_enabled=True))

    def disable_totp(self, *, user_id: int, password: str, code: str) -> User:
        """Disable 2FA after verifying both account password and active TOTP code."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        if not self._password_hasher.verify_password(password, user.password_hash):
            raise AuthenticationError("Password is incorrect.")
        if user.totp_enabled and user.totp_secret and not verify_totp_code(user.totp_secret, code):
            raise ValidationError("Invalid 6-digit authenticator code.")
        return self._user_repo.update_user(replace(user, totp_secret=None, totp_enabled=False))

    def change_password(
        self,
        *,
        user_id: int,
        current_password: str,
        new_password: str,
    ) -> User:
        """Verify current password, validate strength, rotate hash, and revoke old JWTs."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        if not self._password_hasher.verify_password(current_password, user.password_hash):
            raise AuthenticationError("Current password is incorrect.")
        validate_password_strength(new_password)
        if current_password == new_password:
            raise ValidationError("New password must be different from your current password.")
        updated = replace(
            user,
            password_hash=self._password_hasher.hash_password(new_password),
            token_version=user.token_version + 1,
        )
        return self._user_repo.update_user(updated)

    def delete_account(self, *, user_id: int, password: str) -> None:
        """Verify password, purge sessions, and permanently remove user + indexes."""
        user = self._user_repo.get_by_id(user_id)
        if user is None:
            raise AuthenticationError("User account not found.")
        if not self._password_hasher.verify_password(password, user.password_hash):
            raise AuthenticationError("Password is incorrect.")
        if self._session_repo is not None:
            self._session_repo.delete_all_for_user(user_id)
        self._user_repo.delete_user(user_id)
