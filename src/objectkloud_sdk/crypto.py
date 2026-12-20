"""Zero-knowledge client-side AES-256-GCM streaming cryptography."""

from __future__ import annotations

import os
import struct
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from typing import BinaryIO

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

from objectkloud_sdk.exceptions import DecryptionError, EncryptionError

ALGORITHM_AES_256_GCM_CHUNKED = "AES-256-GCM-CHUNKED-V1"
KDF_PBKDF2_SHA256 = "PBKDF2-SHA256"
KDF_RAW_KEY = "RAW-KEY"
AES_256_KEY_BYTES = 32
GCM_NONCE_PREFIX_BYTES = 8
GCM_TAG_BYTES = 16
DEFAULT_CHUNK_SIZE_BYTES = 1024 * 1024  # 1 MiB plaintext per authenticated chunk
DEFAULT_PBKDF2_ITERATIONS = 200_000


def generate_key() -> bytes:
    """Generate a cryptographically random 256-bit (32-byte) AES key."""
    return os.urandom(AES_256_KEY_BYTES)


def derive_key_from_passphrase(
    passphrase: str,
    *,
    salt: bytes,
    iterations: int = DEFAULT_PBKDF2_ITERATIONS,
) -> bytes:
    """Derive a 256-bit AES key from passphrase + salt using PBKDF2-HMAC-SHA256."""
    if not passphrase:
        raise EncryptionError("Passphrase must not be empty.")
    if len(salt) < 8:
        raise EncryptionError("KDF salt must be at least 8 bytes.")
    if iterations < 1:
        raise EncryptionError("KDF iterations must be positive.")

    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=AES_256_KEY_BYTES,
        salt=salt,
        iterations=iterations,
    )
    return kdf.derive(passphrase.encode("utf-8"))


def _validate_aes_key(key_bytes: bytes) -> bytes:
    if len(key_bytes) != AES_256_KEY_BYTES:
        raise EncryptionError(
            f"AES-256-GCM requires a {AES_256_KEY_BYTES}-byte key (got {len(key_bytes)} bytes)."
        )
    return key_bytes


def _chunk_nonce(nonce_prefix: bytes, chunk_index: int) -> bytes:
    if chunk_index < 0 or chunk_index > 0xFFFFFFFF:
        raise EncryptionError("Chunk index out of 32-bit range.")
    return nonce_prefix + struct.pack(">I", chunk_index)


def _chunk_aad(chunk_index: int, is_last: bool) -> bytes:
    return struct.pack(">I?", chunk_index, is_last)


def encrypted_size_for_plaintext(
    plaintext_size: int,
    *,
    chunk_size: int = DEFAULT_CHUNK_SIZE_BYTES,
) -> int:
    """Compute exact total ciphertext byte size for a known plaintext length."""
    if plaintext_size < 0 or chunk_size <= 0:
        raise EncryptionError("plaintext_size must be non-negative and chunk_size positive.")
    if plaintext_size == 0:
        return GCM_TAG_BYTES
    num_chunks = (plaintext_size + chunk_size - 1) // chunk_size
    return plaintext_size + (num_chunks * GCM_TAG_BYTES)


@dataclass(frozen=True, slots=True)
class EncryptionEnvelope:
    """Key material (client-only) paired with non-secret server metadata."""

    key_bytes: bytes
    nonce_prefix: bytes
    chunk_size: int
    metadata: dict[str, str]

    @classmethod
    def create(
        cls,
        *,
        passphrase: str | None = None,
        key_bytes: bytes | None = None,
        chunk_size: int = DEFAULT_CHUNK_SIZE_BYTES,
        iterations: int = DEFAULT_PBKDF2_ITERATIONS,
    ) -> EncryptionEnvelope:
        """Build a fresh per-object EncryptionEnvelope without exposing secret keys."""
        if (passphrase is None) == (key_bytes is None):
            raise EncryptionError("Provide exactly one of 'passphrase' or 'key_bytes'.")
        if chunk_size <= 0:
            raise EncryptionError("chunk_size must be positive.")

        nonce_prefix = os.urandom(GCM_NONCE_PREFIX_BYTES)
        if passphrase is not None:
            salt = os.urandom(16)
            derived = derive_key_from_passphrase(
                passphrase,
                salt=salt,
                iterations=iterations,
            )
            metadata = {
                "algorithm": ALGORITHM_AES_256_GCM_CHUNKED,
                "kdf": KDF_PBKDF2_SHA256,
                "salt": salt.hex(),
                "iterations": str(iterations),
                "nonce_prefix": nonce_prefix.hex(),
                "chunk_size": str(chunk_size),
            }
            return cls(
                key_bytes=derived,
                nonce_prefix=nonce_prefix,
                chunk_size=chunk_size,
                metadata=metadata,
            )

        assert key_bytes is not None
        validated = _validate_aes_key(key_bytes)
        metadata = {
            "algorithm": ALGORITHM_AES_256_GCM_CHUNKED,
            "kdf": KDF_RAW_KEY,
            "nonce_prefix": nonce_prefix.hex(),
            "chunk_size": str(chunk_size),
        }
        return cls(
            key_bytes=validated,
            nonce_prefix=nonce_prefix,
            chunk_size=chunk_size,
            metadata=metadata,
        )

    @classmethod
    def from_server_metadata(
        cls,
        metadata: dict[str, str],
        *,
        passphrase: str | None = None,
        key_bytes: bytes | None = None,
    ) -> EncryptionEnvelope:
        """Reconstruct client decryption material from non-secret server metadata + user secret."""
        algorithm = metadata.get("algorithm")
        if algorithm != ALGORITHM_AES_256_GCM_CHUNKED:
            raise DecryptionError(f"Unsupported encryption algorithm: {algorithm!r}.")

        try:
            nonce_prefix = bytes.fromhex(metadata["nonce_prefix"])
            chunk_size = int(metadata["chunk_size"])
        except (KeyError, ValueError) as exc:
            raise DecryptionError("Malformed encryption metadata returned by server.") from exc

        if len(nonce_prefix) != GCM_NONCE_PREFIX_BYTES or chunk_size <= 0:
            raise DecryptionError("Invalid nonce_prefix or chunk_size in encryption metadata.")

        kdf_name = metadata.get("kdf", KDF_RAW_KEY)
        if kdf_name == KDF_PBKDF2_SHA256:
            if passphrase is None:
                raise DecryptionError("Passphrase is required to decrypt this object.")
            try:
                salt = bytes.fromhex(metadata["salt"])
                iterations = int(metadata["iterations"])
            except (KeyError, ValueError) as exc:
                raise DecryptionError("Missing or malformed PBKDF2 metadata.") from exc
            resolved_key = derive_key_from_passphrase(
                passphrase,
                salt=salt,
                iterations=iterations,
            )
        elif kdf_name == KDF_RAW_KEY:
            if key_bytes is None:
                raise DecryptionError("256-bit key_bytes is required to decrypt this object.")
            resolved_key = _validate_aes_key(key_bytes)
        else:
            raise DecryptionError(f"Unsupported key derivation scheme: {kdf_name!r}.")

        return cls(
            key_bytes=resolved_key,
            nonce_prefix=nonce_prefix,
            chunk_size=chunk_size,
            metadata=dict(metadata),
        )


def iter_encrypted_file(
    file_obj: BinaryIO,
    envelope: EncryptionEnvelope,
) -> Iterator[bytes]:
    """Stream-encrypt a binary file into authenticated AES-256-GCM chunks."""
    aesgcm = AESGCM(envelope.key_bytes)
    chunk_index = 0
    current = file_obj.read(envelope.chunk_size)

    if not current:
        # Empty file still produces an authenticated 16-byte tag for EOF integrity.
        nonce = _chunk_nonce(envelope.nonce_prefix, 0)
        aad = _chunk_aad(0, True)
        yield aesgcm.encrypt(nonce, b"", aad)
        return

    while current:
        nxt = file_obj.read(envelope.chunk_size)
        is_last = len(nxt) == 0
        nonce = _chunk_nonce(envelope.nonce_prefix, chunk_index)
        aad = _chunk_aad(chunk_index, is_last)
        yield aesgcm.encrypt(nonce, current, aad)
        chunk_index += 1
        current = nxt


def iter_decrypted_chunks(
    ciphertext_chunks: Iterable[bytes],
    envelope: EncryptionEnvelope,
) -> Iterator[bytes]:
    """Stream-decrypt ciphertext chunks and verify chunk order + EOF integrity."""
    aesgcm = AESGCM(envelope.key_bytes)
    frame_size = envelope.chunk_size + GCM_TAG_BYTES
    buffer = bytearray()
    chunk_index = 0

    for piece in ciphertext_chunks:
        if not piece:
            continue
        buffer.extend(piece)
        # Strictly '>' guarantees at least 1 byte follows, so is_last=False is certain.
        while len(buffer) > frame_size:
            frame = bytes(buffer[:frame_size])
            del buffer[:frame_size]
            nonce = _chunk_nonce(envelope.nonce_prefix, chunk_index)
            aad = _chunk_aad(chunk_index, False)
            try:
                yield aesgcm.decrypt(nonce, frame, aad)
            except InvalidTag as exc:
                raise DecryptionError(
                    "Ciphertext authentication failed (wrong key or modified data)."
                ) from exc
            chunk_index += 1

    if len(buffer) < GCM_TAG_BYTES:
        raise DecryptionError("Encrypted payload is truncated or missing authentication tag.")

    nonce = _chunk_nonce(envelope.nonce_prefix, chunk_index)
    aad = _chunk_aad(chunk_index, True)
    try:
        yield aesgcm.decrypt(nonce, bytes(buffer), aad)
    except InvalidTag as exc:
        raise DecryptionError(
            "Ciphertext authentication failed (wrong key, wrong passphrase, or truncated data)."
        ) from exc


def encrypt_bytes(
    plaintext: bytes,
    *,
    passphrase: str | None = None,
    key_bytes: bytes | None = None,
    chunk_size: int = DEFAULT_CHUNK_SIZE_BYTES,
    iterations: int = DEFAULT_PBKDF2_ITERATIONS,
) -> tuple[bytes, dict[str, str]]:
    """Encrypt an in-memory bytes payload and return (ciphertext, non_secret_metadata)."""
    import io

    envelope = EncryptionEnvelope.create(
        passphrase=passphrase,
        key_bytes=key_bytes,
        chunk_size=chunk_size,
        iterations=iterations,
    )
    ciphertext = b"".join(iter_encrypted_file(io.BytesIO(plaintext), envelope))
    return ciphertext, envelope.metadata


def decrypt_bytes(
    ciphertext: bytes,
    metadata: dict[str, str],
    *,
    passphrase: str | None = None,
    key_bytes: bytes | None = None,
) -> bytes:
    """Decrypt an in-memory ciphertext payload using server metadata + caller secret."""
    envelope = EncryptionEnvelope.from_server_metadata(
        metadata,
        passphrase=passphrase,
        key_bytes=key_bytes,
    )
    return b"".join(iter_decrypted_chunks([ciphertext], envelope))
