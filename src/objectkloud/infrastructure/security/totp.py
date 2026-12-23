"""Re-exports domain TOTP helpers under infrastructure.security."""

from objectkloud.domain.totp import (
    build_otpauth_uri,
    current_totp_code,
    generate_totp_secret,
    verify_totp_code,
)

__all__ = [
    "build_otpauth_uri",
    "current_totp_code",
    "generate_totp_secret",
    "verify_totp_code",
]
