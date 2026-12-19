"""Authentication, registration, and user quota endpoints for API v1."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, status
from pydantic import BaseModel, Field

from objectcloud.api.dependencies import AuthServiceDep, CurrentUserDep
from objectcloud.domain.users import User

router = APIRouter(prefix="/auth", tags=["Auth"])


class RegisterRequest(BaseModel):
    """Payload to register a new ObjectCloud user account."""

    username: str = Field(..., min_length=3, max_length=32)
    password: str = Field(..., min_length=8, max_length=128)


class LoginRequest(BaseModel):
    """Credentials payload to obtain an access token."""

    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class UserResponse(BaseModel):
    """Public user profile and storage quota summary (never includes password_hash)."""

    id: int
    username: str
    quota_bytes: int
    used_bytes: int
    available_bytes: int
    created_at: datetime
    is_active: bool

    @classmethod
    def from_domain(cls, user: User) -> UserResponse:
        """Map a domain User entity into its safe public HTTP representation."""
        return cls(
            id=user.id,
            username=user.username,
            quota_bytes=user.quota_bytes,
            used_bytes=user.used_bytes,
            available_bytes=user.available_bytes,
            created_at=user.created_at,
            is_active=user.is_active,
        )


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
    description="Create a new ObjectCloud account with the configured default storage quota.",
)
async def register_user(
    payload: RegisterRequest,
    auth_service: AuthServiceDep,
) -> UserResponse:
    """Register a new user account."""
    user = auth_service.register(username=payload.username, password=payload.password)
    return UserResponse.from_domain(user)


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Login",
    description="Verify username and password and issue a signed JWT bearer token.",
)
async def login_user(
    payload: LoginRequest,
    auth_service: AuthServiceDep,
) -> TokenResponse:
    """Authenticate credentials and issue an access token."""
    result = auth_service.login(username=payload.username, password=payload.password)
    return TokenResponse(
        access_token=result.access_token,
        token_type=result.token_type,
        expires_in=result.expires_in,
        user=UserResponse.from_domain(result.user),
    )


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Current User Profile",
    description="Return the authenticated user's profile and storage quota metrics.",
)
async def get_me(current_user: CurrentUserDep) -> UserResponse:
    """Return profile and storage quota details for the authenticated caller."""
    return UserResponse.from_domain(current_user)
