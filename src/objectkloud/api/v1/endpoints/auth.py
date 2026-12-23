"""Authentication, registration, and user quota endpoints for API v1."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Request, Response, status
from pydantic import BaseModel, Field

from objectkloud.api.dependencies import (
    AuthServiceDep,
    BucketServiceDep,
    CurrentUserDep,
    CurrentUserSessionDep,
    RateLimiterDep,
    SettingsDep,
    ShareRepositoryDep,
    is_admin_user,
    resolve_client_ip,
)
from objectkloud.core.exceptions import ConflictError
from objectkloud.domain.users import User, UserSession

router = APIRouter(prefix="/auth", tags=["Auth"])


class RegisterRequest(BaseModel):
    """Payload to register a new ObjectKloud user account."""

    username: str = Field(..., min_length=3, max_length=32)
    email: str = Field(default="", max_length=254)
    password: str = Field(..., min_length=8, max_length=128)


class VerifyEmailRequest(BaseModel):
    """Payload to verify an account email address with a 6-digit OTP code."""

    email: str = Field(..., min_length=3, max_length=254)
    code: str = Field(..., min_length=6, max_length=6)


class ResendVerificationRequest(BaseModel):
    """Payload to request a new email verification code."""

    email: str = Field(..., min_length=3, max_length=254)


class LoginRequest(BaseModel):
    """Credentials payload to obtain an access token (accepts username or email)."""

    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)
    totp_code: str = Field(default="", max_length=12)


class UserResponse(BaseModel):
    """Public user profile and storage quota summary (never includes password_hash)."""

    id: int
    username: str
    email: str = ""
    email_verified: bool = True
    verification_required: bool = False
    totp_enabled: bool = False
    quota_bytes: int
    used_bytes: int
    available_bytes: int
    created_at: datetime
    is_active: bool
    is_admin: bool = False

    @classmethod
    def from_domain(
        cls,
        user: User,
        *,
        is_admin: bool = False,
        verification_required: bool = False,
    ) -> UserResponse:
        """Map a domain User entity into its safe public HTTP representation."""
        return cls(
            id=user.id,
            username=user.username,
            email=user.email,
            email_verified=user.email_verified,
            verification_required=verification_required,
            totp_enabled=user.totp_enabled,
            quota_bytes=user.quota_bytes,
            used_bytes=user.used_bytes,
            available_bytes=user.available_bytes,
            created_at=user.created_at,
            is_active=user.is_active,
            is_admin=is_admin,
        )


class MessageResponse(BaseModel):
    """Simple confirmation response message."""

    message: str


class ChangePasswordRequest(BaseModel):
    """Payload to rotate the authenticated user's password."""

    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class DeleteAccountRequest(BaseModel):
    """Payload confirming permanent account deletion."""

    password: str = Field(..., min_length=1, max_length=128)


class EmailChangeRequest(BaseModel):
    """Payload to initiate an OTP-verified email address change."""

    new_email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)


class EmailChangeConfirmRequest(BaseModel):
    """Payload confirming email address change with 6-digit OTP."""

    code: str = Field(..., min_length=6, max_length=6)


class TotpSetupResponse(BaseModel):
    """Authenticator app enrollment secret and otpauth:// URI."""

    secret: str
    otpauth_uri: str


class TotpCodeRequest(BaseModel):
    """6-digit TOTP verification code."""

    code: str = Field(..., min_length=6, max_length=6)


class TotpDisableRequest(BaseModel):
    """Password + 6-digit TOTP code to disable 2FA."""

    password: str = Field(..., min_length=1, max_length=128)
    code: str = Field(..., min_length=6, max_length=6)


class SessionResponse(BaseModel):
    """Active device login session metadata."""

    session_id: str
    device_label: str
    ip_address: str
    created_at: datetime
    last_seen_at: datetime
    is_current: bool

    @classmethod
    def from_domain(cls, sess: UserSession, *, current_session_id: str) -> SessionResponse:
        """Convert domain UserSession into API response schema."""
        return cls(
            session_id=sess.session_id,
            device_label=sess.device_label,
            ip_address=sess.ip_address,
            created_at=sess.created_at,
            last_seen_at=sess.last_seen_at,
            is_current=bool(current_session_id and sess.session_id == current_session_id),
        )


class SessionListResponse(BaseModel):
    """List of active login sessions for the authenticated user."""

    sessions: list[SessionResponse]
    count: int


def _summarize_user_agent(raw_ua: str) -> str:
    ua = raw_ua.strip()
    if not ua:
        return "API / CLI Client"
    lower = ua.lower()
    browser = (
        "Chrome"
        if "chrome" in lower and "edg" not in lower
        else "Edge"
        if "edg" in lower
        else "Safari"
        if "safari" in lower
        else "Firefox"
        if "firefox" in lower
        else "Client"
    )
    os_name = (
        "macOS"
        if "mac os" in lower or "macintosh" in lower
        else "Windows"
        if "windows" in lower
        else "iOS"
        if "iphone" in lower or "ipad" in lower
        else "Android"
        if "android" in lower
        else "Linux"
        if "linux" in lower
        else ""
    )
    return f"{browser} on {os_name}".strip() if os_name else browser


class TokenResponse(BaseModel):
    """Bearer access token response returned on login."""

    access_token: str
    token_type: str
    expires_in: int
    user: UserResponse


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register User",
    description=(
        "Create a new ObjectKloud account with the configured default storage quota "
        "and send an email verification code when verification is enabled."
    ),
)
async def register_user(
    request: Request,
    payload: RegisterRequest,
    auth_service: AuthServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> UserResponse:
    """Register a new user account."""
    rate_limiter.check(
        scope="auth_register",
        key=resolve_client_ip(request, settings),
        max_requests=settings.auth_rate_limit_register_max,
        window_seconds=settings.auth_rate_limit_register_window_seconds,
    )
    user = auth_service.register(
        username=payload.username,
        email=payload.email,
        password=payload.password,
    )
    return UserResponse.from_domain(
        user,
        is_admin=is_admin_user(user, settings),
        verification_required=settings.require_email_verification and not user.email_verified,
    )


@router.post(
    "/verify-email",
    response_model=UserResponse,
    summary="Verify Email",
    description="Confirm ownership of the registered email address using its 6-digit OTP code.",
)
async def verify_email(
    request: Request,
    payload: VerifyEmailRequest,
    auth_service: AuthServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> UserResponse:
    """Verify a user's email address."""
    rate_limiter.check(
        scope="auth_verify",
        key=resolve_client_ip(request, settings),
        max_requests=settings.auth_rate_limit_verify_max,
        window_seconds=settings.auth_rate_limit_verify_window_seconds,
    )
    user = auth_service.verify_email(email=payload.email, code=payload.code)
    return UserResponse.from_domain(user, is_admin=is_admin_user(user, settings))


@router.post(
    "/resend-verification",
    response_model=MessageResponse,
    summary="Resend Verification Code",
    description="Send a fresh 6-digit verification code if an unverified account exists.",
)
async def resend_verification(
    request: Request,
    payload: ResendVerificationRequest,
    auth_service: AuthServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> MessageResponse:
    """Resend an email verification OTP without leaking whether the email is registered."""
    rate_limiter.check(
        scope="auth_resend",
        key=resolve_client_ip(request, settings),
        max_requests=settings.auth_rate_limit_verify_max,
        window_seconds=settings.auth_rate_limit_verify_window_seconds,
    )
    auth_service.resend_verification(email=payload.email)
    return MessageResponse(
        message="If an unverified account exists for that email, a new code has been sent."
    )


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Login",
    description="Verify username/email and password and issue a signed JWT bearer token.",
)
async def login_user(
    request: Request,
    payload: LoginRequest,
    auth_service: AuthServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> TokenResponse:
    """Authenticate credentials and issue an access token."""
    client_ip = resolve_client_ip(request, settings)
    rate_limiter.check(
        scope="auth_login",
        key=client_ip,
        max_requests=settings.auth_rate_limit_login_max,
        window_seconds=settings.auth_rate_limit_login_window_seconds,
    )
    device_label = _summarize_user_agent(request.headers.get("user-agent", ""))
    result = auth_service.login(
        username=payload.username,
        password=payload.password,
        totp_code=payload.totp_code,
        device_label=device_label,
        ip_address=client_ip,
    )
    return TokenResponse(
        access_token=result.access_token,
        token_type=result.token_type,
        expires_in=result.expires_in,
        user=UserResponse.from_domain(
            result.user,
            is_admin=is_admin_user(result.user, settings),
        ),
    )


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Current User Profile",
    description="Return the authenticated user's profile and storage quota metrics.",
)
async def get_me(current_user: CurrentUserDep, settings: SettingsDep) -> UserResponse:
    """Return profile and storage quota details for the authenticated caller."""
    return UserResponse.from_domain(
        current_user,
        is_admin=is_admin_user(current_user, settings),
    )


@router.post(
    "/change-password",
    response_model=MessageResponse,
    summary="Change Password",
    description="Verify the current password and update the account password hash.",
)
async def change_password(
    request: Request,
    payload: ChangePasswordRequest,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> MessageResponse:
    """Rotate the authenticated user's password and invalidate prior JWTs."""
    rate_limiter.check(
        scope="auth_change_password",
        key=f"{current_user.id}:{resolve_client_ip(request, settings)}",
        max_requests=settings.auth_rate_limit_login_max,
        window_seconds=settings.auth_rate_limit_login_window_seconds,
    )
    auth_service.change_password(
        user_id=current_user.id,
        current_password=payload.current_password,
        new_password=payload.new_password,
    )
    return MessageResponse(message="Password updated successfully. Please sign in again.")


@router.delete(
    "/me",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete Account",
    description="Permanently delete the authenticated user's account once all buckets are removed.",
)
async def delete_account(
    request: Request,
    payload: DeleteAccountRequest,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
    bucket_service: BucketServiceDep,
    share_repo: ShareRepositoryDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> Response:
    """Delete the caller's account after confirming password and zero remaining buckets."""
    rate_limiter.check(
        scope="auth_delete_account",
        key=f"{current_user.id}:{resolve_client_ip(request, settings)}",
        max_requests=settings.auth_rate_limit_login_max,
        window_seconds=settings.auth_rate_limit_login_window_seconds,
    )
    buckets = bucket_service.list_user_buckets(owner_id=current_user.id)
    if buckets:
        raise ConflictError(
            f"Delete your {len(buckets)} remaining bucket(s) before deleting your account.",
            details={"bucket_count": len(buckets)},
        )
    auth_service.delete_account(user_id=current_user.id, password=payload.password)
    share_repo.delete_all_for_user(current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Email Change (OTP Verified) ---
@router.post(
    "/request-email-change",
    response_model=MessageResponse,
    summary="Request Email Change",
    description="Verify password and send a 6-digit OTP to the new email address.",
)
async def request_email_change(
    request: Request,
    payload: EmailChangeRequest,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
    rate_limiter: RateLimiterDep,
    settings: SettingsDep,
) -> MessageResponse:
    """Start an OTP-verified email address change."""
    rate_limiter.check(
        scope="auth_email_change",
        key=f"{current_user.id}:{resolve_client_ip(request, settings)}",
        max_requests=settings.auth_rate_limit_verify_max,
        window_seconds=settings.auth_rate_limit_verify_window_seconds,
    )
    auth_service.request_email_change(
        user_id=current_user.id,
        new_email=payload.new_email,
        password=payload.password,
    )
    return MessageResponse(message="Verification code sent to your new email address.")


@router.post(
    "/confirm-email-change",
    response_model=UserResponse,
    summary="Confirm Email Change",
    description="Verify the 6-digit OTP sent to the new email and update the account.",
)
async def confirm_email_change(
    payload: EmailChangeConfirmRequest,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
    settings: SettingsDep,
) -> UserResponse:
    """Finalize pending email address change."""
    updated = auth_service.confirm_email_change(user_id=current_user.id, code=payload.code)
    return UserResponse.from_domain(updated, is_admin=is_admin_user(updated, settings))


# --- Two-Factor Authentication (TOTP RFC 6238) ---
@router.post(
    "/2fa/setup",
    response_model=TotpSetupResponse,
    summary="Setup 2FA (TOTP)",
    description="Generate a TOTP authenticator secret and otpauth:// URI.",
)
async def setup_2fa(
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
) -> TotpSetupResponse:
    """Generate a new pending TOTP secret for Google Authenticator / Authy."""
    secret, uri = auth_service.setup_totp(user_id=current_user.id)
    return TotpSetupResponse(secret=secret, otpauth_uri=uri)


@router.post(
    "/2fa/enable",
    response_model=UserResponse,
    summary="Enable 2FA (TOTP)",
    description="Verify a live 6-digit authenticator code and enable 2FA.",
)
async def enable_2fa(
    payload: TotpCodeRequest,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
    settings: SettingsDep,
) -> UserResponse:
    """Activate TOTP 2FA on the caller's account."""
    updated = auth_service.enable_totp(user_id=current_user.id, code=payload.code)
    return UserResponse.from_domain(updated, is_admin=is_admin_user(updated, settings))


@router.post(
    "/2fa/disable",
    response_model=UserResponse,
    summary="Disable 2FA (TOTP)",
    description="Verify password and active TOTP code to disable 2FA.",
)
async def disable_2fa(
    payload: TotpDisableRequest,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
    settings: SettingsDep,
) -> UserResponse:
    """Deactivate TOTP 2FA safely."""
    updated = auth_service.disable_totp(
        user_id=current_user.id,
        password=payload.password,
        code=payload.code,
    )
    return UserResponse.from_domain(updated, is_admin=is_admin_user(updated, settings))


# --- Active Sessions & Remote Revocation ---
@router.get(
    "/sessions",
    response_model=SessionListResponse,
    summary="List Active Sessions",
    description="Return active device login sessions for the authenticated user.",
)
async def list_sessions(
    auth_pair: CurrentUserSessionDep,
    auth_service: AuthServiceDep,
) -> SessionListResponse:
    """List active login sessions for the caller."""
    user, current_sid = auth_pair
    sessions = auth_service.list_sessions(user_id=user.id)
    items = [SessionResponse.from_domain(s, current_session_id=current_sid) for s in sessions]
    return SessionListResponse(sessions=items, count=len(items))


@router.delete(
    "/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke Device Session",
    description="Immediately revoke a specific login session belonging to the caller.",
)
async def revoke_session(
    session_id: str,
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
) -> Response:
    """Revoke a single device session."""
    auth_service.revoke_session(session_id=session_id, user_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/logout-all",
    response_model=MessageResponse,
    summary="Logout All Devices",
    description="Revoke every active login session and bump token_version globally.",
)
async def logout_all_devices(
    current_user: CurrentUserDep,
    auth_service: AuthServiceDep,
) -> MessageResponse:
    """Immediately log out every device session."""
    revoked = auth_service.logout_all_sessions(user_id=current_user.id)
    return MessageResponse(message=f"Signed out from {revoked} active session(s).")
