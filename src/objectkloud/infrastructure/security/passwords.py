"""Memory-hard salted password hashing using OpenSSL scrypt."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets


class ScryptPasswordHasher:
    """PasswordHasher implementation using salted scrypt and constant-time comparison."""

    _SCHEME = "scrypt"

    def __init__(
        self,
        *,
        n: int = 16384,
        r: int = 8,
        p: int = 1,
        dklen: int = 32,
    ) -> None:
        self._n = n
        self._r = r
        self._p = p
        self._dklen = dklen
        self._dummy_hash: str | None = None

    @staticmethod
    def _derive(password: str, salt: bytes, *, n: int, r: int, p: int, dklen: int) -> bytes:
        maxmem = max(33_554_432, 256 * r * n)
        return hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            maxmem=maxmem,
            dklen=dklen,
        )

    def hash_password(self, password: str) -> str:
        """Hash password with a fresh 16-byte random salt."""
        salt = secrets.token_bytes(16)
        derived = self._derive(
            password,
            salt,
            n=self._n,
            r=self._r,
            p=self._p,
            dklen=self._dklen,
        )
        salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
        dk_b64 = base64.urlsafe_b64encode(derived).decode("ascii")
        return f"{self._SCHEME}${self._n}${self._r}${self._p}${salt_b64}${dk_b64}"

    def verify_password(self, password: str, stored_hash: str) -> bool:
        """Verify plaintext password against stored self-describing scrypt hash."""
        parts = stored_hash.split("$")
        if len(parts) != 6 or parts[0] != self._SCHEME:
            return False

        try:
            n = int(parts[1])
            r = int(parts[2])
            p = int(parts[3])
            salt = base64.urlsafe_b64decode(parts[4].encode("ascii"))
            expected_dk = base64.urlsafe_b64decode(parts[5].encode("ascii"))
        except (ValueError, TypeError):
            return False

        if n <= 1 or r <= 0 or p <= 0 or not expected_dk:
            return False

        candidate_dk = self._derive(
            password,
            salt,
            n=n,
            r=r,
            p=p,
            dklen=len(expected_dk),
        )
        return hmac.compare_digest(candidate_dk, expected_dk)

    def verify_dummy(self, password: str) -> None:
        """Run a real scrypt verification against a dummy hash to equalize unknown-user timing."""
        if self._dummy_hash is None:
            self._dummy_hash = self.hash_password("objectkloud-dummy-timing-password")
        self.verify_password(password, self._dummy_hash)
