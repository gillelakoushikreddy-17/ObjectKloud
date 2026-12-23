"""Stateless HMAC-SHA256 JWT token issuer and verifier."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any

from objectkloud.application.auth import TokenClaims
from objectkloud.core.exceptions import AuthenticationError


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


class JWTTokenService:
    """Issues and validates HS256 JSON Web Tokens using constant-time HMAC checks."""

    def __init__(self, *, secret_key: str, ttl_seconds: int) -> None:
        if not secret_key:
            raise ValueError("secret_key must not be empty.")
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be positive.")
        self._secret = secret_key.encode("utf-8")
        self._ttl_seconds = ttl_seconds

    def _sign(self, signing_input: str) -> str:
        sig = hmac.new(self._secret, signing_input.encode("ascii"), hashlib.sha256).digest()
        return _b64url_encode(sig)

    def create_access_token(
        self,
        *,
        user_id: int,
        username: str,
        token_version: int = 0,
        session_id: str = "",
    ) -> str:
        """Create a signed HS256 JWT containing user identity, version, session, and expiry."""
        now = int(time.time())
        header = {"alg": "HS256", "typ": "JWT"}
        payload = {
            "sub": str(user_id),
            "username": username,
            "tv": token_version,
            "sid": session_id,
            "iat": now,
            "exp": now + self._ttl_seconds,
        }
        header_b64 = _b64url_encode(
            json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")
        )
        payload_b64 = _b64url_encode(
            json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        )
        signing_input = f"{header_b64}.{payload_b64}"
        signature_b64 = self._sign(signing_input)
        return f"{signing_input}.{signature_b64}"

    def verify_access_token(self, token: str) -> TokenClaims:
        """Verify JWT structure, algorithm, HMAC signature, and expiration."""
        parts = token.split(".")
        if len(parts) != 3:
            raise AuthenticationError("Invalid authentication token.")

        header_b64, payload_b64, signature_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}"
        expected_signature = self._sign(signing_input)

        if not hmac.compare_digest(signature_b64, expected_signature):
            raise AuthenticationError("Invalid authentication token.")

        try:
            header = self._decode_json_object(header_b64)
            payload = self._decode_json_object(payload_b64)
        except Exception as exc:
            raise AuthenticationError("Invalid authentication token.") from exc

        if header.get("alg") != "HS256" or header.get("typ") != "JWT":
            raise AuthenticationError("Unsupported authentication token algorithm.")

        exp = payload.get("exp")
        iat = payload.get("iat")
        sub = payload.get("sub")
        username = payload.get("username")

        if (
            not isinstance(exp, int)
            or isinstance(exp, bool)
            or not isinstance(iat, int)
            or isinstance(iat, bool)
            or not isinstance(sub, str)
            or not isinstance(username, str)
        ):
            raise AuthenticationError("Malformed authentication token claims.")

        try:
            user_id = int(sub)
        except ValueError as exc:
            raise AuthenticationError("Malformed authentication token subject.") from exc

        if user_id <= 0:
            raise AuthenticationError("Malformed authentication token subject.")

        raw_tv = payload.get("tv", 0)
        if not isinstance(raw_tv, int) or isinstance(raw_tv, bool) or raw_tv < 0:
            raise AuthenticationError("Malformed authentication token version.")

        raw_sid = payload.get("sid", "")
        if not isinstance(raw_sid, str):
            raise AuthenticationError("Malformed authentication token session.")

        if int(time.time()) >= exp:
            raise AuthenticationError("Authentication token has expired.")

        return TokenClaims(
            user_id=user_id,
            username=username,
            issued_at=iat,
            expires_at=exp,
            token_version=raw_tv,
            session_id=raw_sid,
        )

    @staticmethod
    def _decode_json_object(segment: str) -> dict[str, Any]:
        decoded = json.loads(_b64url_decode(segment).decode("utf-8"))
        if not isinstance(decoded, dict):
            raise ValueError("JWT segment must decode to a JSON object.")
        return decoded
