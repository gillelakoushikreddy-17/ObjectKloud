"""Unit tests for client-side AES-256-GCM encryption and server metadata guards."""

from __future__ import annotations

import os

import pytest

from objectkloud.core.exceptions import ValidationError
from objectkloud.domain.objects import validate_encryption_metadata
from objectkloud_sdk.crypto import (
    DEFAULT_CHUNK_SIZE_BYTES,
    EncryptionEnvelope,
    decrypt_bytes,
    encrypt_bytes,
    encrypted_size_for_plaintext,
    generate_key,
    iter_decrypted_chunks,
)
from objectkloud_sdk.exceptions import DecryptionError, EncryptionError


def test_encrypted_size_calculation() -> None:
    """Verify exact ciphertext length prediction for empty, exact, and partial chunks."""
    assert encrypted_size_for_plaintext(0, chunk_size=64) == 16
    assert encrypted_size_for_plaintext(64, chunk_size=64) == 64 + 16
    assert encrypted_size_for_plaintext(65, chunk_size=64) == 65 + 32
    assert encrypted_size_for_plaintext(128, chunk_size=64) == 128 + 32


@pytest.mark.parametrize(
    ("plaintext", "chunk_size"),
    [
        (b"", 64),
        (b"exact-one-block!" * 4, 64),
        (os.urandom(250), 64),
        (b"small-object", DEFAULT_CHUNK_SIZE_BYTES),
    ],
)
def test_encrypt_decrypt_roundtrip_passphrase_and_raw_key(
    plaintext: bytes,
    chunk_size: int,
) -> None:
    """Verify AES-256-GCM chunked roundtrip with both passphrase and raw 32-byte key."""
    # Passphrase KDF mode (low iterations only for unit test speed).
    ciphertext, meta = encrypt_bytes(
        plaintext,
        passphrase="correct-horse-battery-staple",
        chunk_size=chunk_size,
        iterations=1000,
    )
    assert len(ciphertext) == encrypted_size_for_plaintext(len(plaintext), chunk_size=chunk_size)
    assert "salt" in meta
    assert "passphrase" not in meta
    assert decrypt_bytes(ciphertext, meta, passphrase="correct-horse-battery-staple") == plaintext

    # Raw 256-bit key mode + tiny network chunk boundaries during decryption.
    raw_key = generate_key()
    cipher2, meta2 = encrypt_bytes(plaintext, key_bytes=raw_key, chunk_size=chunk_size)
    envelope = EncryptionEnvelope.from_server_metadata(meta2, key_bytes=raw_key)
    tiny_slices = [cipher2[idx : idx + 7] for idx in range(0, len(cipher2), 7)]
    assert b"".join(iter_decrypted_chunks(tiny_slices, envelope)) == plaintext


def test_tampering_wrong_key_truncation_and_reordering_fail() -> None:
    """Verify AES-GCM catches wrong passphrase, bit flips, truncation, and chunk swaps."""
    plaintext = b"A" * 64 + b"B" * 64 + b"C" * 10
    ciphertext, meta = encrypt_bytes(
        plaintext,
        passphrase="secret-pass",
        chunk_size=64,
        iterations=1000,
    )

    with pytest.raises(DecryptionError):
        decrypt_bytes(ciphertext, meta, passphrase="wrong-pass")

    # Flip 1 bit in middle of chunk 0.
    flipped = bytearray(ciphertext)
    flipped[10] ^= 0x01
    with pytest.raises(DecryptionError):
        decrypt_bytes(bytes(flipped), meta, passphrase="secret-pass")

    # Truncate final chunk off the stream (chunk 1 becomes EOF -> is_last AAD mismatch!).
    truncated = ciphertext[: 2 * (64 + 16)]
    with pytest.raises(DecryptionError):
        decrypt_bytes(truncated, meta, passphrase="secret-pass")

    # Swap chunk 0 and chunk 1 (chunk index AAD mismatch!).
    frame = 64 + 16
    swapped = ciphertext[frame : 2 * frame] + ciphertext[:frame] + ciphertext[2 * frame :]
    with pytest.raises(DecryptionError):
        decrypt_bytes(swapped, meta, passphrase="secret-pass")

    with pytest.raises(EncryptionError):
        encrypt_bytes(b"abc", key_bytes=b"too-short")


def test_server_encryption_metadata_forbids_secret_fields() -> None:
    """Verify zero-knowledge validation rejects keys, passphrases, and malformed metadata."""
    valid = validate_encryption_metadata(
        {"algorithm": "AES-256-GCM-CHUNKED-V1", "nonce_prefix": "0011223344556677"}
    )
    assert valid is not None
    assert valid["algorithm"] == "AES-256-GCM-CHUNKED-V1"

    for forbidden in ("key", "passphrase", "secret", "password", "private_key"):
        with pytest.raises(ValidationError, match="Zero-knowledge policy forbids"):
            validate_encryption_metadata({"algorithm": "AES", forbidden: "leak"})

    with pytest.raises(ValidationError, match="algorithm"):
        validate_encryption_metadata({"nonce_prefix": "00112233"})
