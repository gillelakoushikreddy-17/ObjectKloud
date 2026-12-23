"""Pure stdlib RFC 6238 TOTP (Time-based One-Time Password) domain helpers for 2FA."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote


def generate_totp_secret(*, num_bytes: int = 20) -> str:
    """Generate a random base32-encoded TOTP shared secret (no '=' padding)."""
    return base64.b32encode(secrets.token_bytes(num_bytes)).decode("ascii").rstrip("=")


def _totp_at(secret: str, *, counter: int, digits: int = 6) -> str:
    normalized = secret.strip().upper().replace(" ", "")
    padding = "=" * (-len(normalized) % 8)
    key = base64.b32decode(normalized + padding, casefold=True)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10**digits)).zfill(digits)


def current_totp_code(
    secret: str,
    *,
    timestamp: float | None = None,
    period: int = 30,
    digits: int = 6,
) -> str:
    """Compute the active TOTP code for timestamp."""
    now = time.time() if timestamp is None else timestamp
    return _totp_at(secret, counter=int(now // period), digits=digits)


def verify_totp_code(
    secret: str,
    code: str,
    *,
    timestamp: float | None = None,
    period: int = 30,
    digits: int = 6,
    valid_window: int = 1,
) -> bool:
    """Verify a 6-digit TOTP code allowing ±valid_window steps in constant time."""
    clean = code.strip().replace(" ", "")
    if len(clean) != digits or not clean.isdigit():
        return False
    now = time.time() if timestamp is None else timestamp
    current_counter = int(now // period)
    matched = False
    for delta in range(-valid_window, valid_window + 1):
        expected = _totp_at(secret, counter=current_counter + delta, digits=digits)
        if hmac.compare_digest(clean, expected):
            matched = True
    return matched


def build_otpauth_uri(*, secret: str, account_name: str, issuer: str = "ObjectKloud") -> str:
    """Return an otpauth:// URI compatible with Google Authenticator / Authy / 1Password."""
    label = quote(f"{issuer}:{account_name}")
    params = f"secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"
    return f"otpauth://totp/{label}?{params}"
