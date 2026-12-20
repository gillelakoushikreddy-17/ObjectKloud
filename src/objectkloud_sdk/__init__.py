"""Standalone ObjectKloud Python SDK with zero-knowledge AES-256-GCM encryption."""

from objectkloud_sdk.client import ObjectKloudClient
from objectkloud_sdk.crypto import (
    ALGORITHM_AES_256_GCM_CHUNKED,
    DEFAULT_CHUNK_SIZE_BYTES,
    DEFAULT_PBKDF2_ITERATIONS,
    EncryptionEnvelope,
    decrypt_bytes,
    derive_key_from_passphrase,
    encrypt_bytes,
    encrypted_size_for_plaintext,
    generate_key,
    iter_decrypted_chunks,
    iter_encrypted_file,
)
from objectkloud_sdk.exceptions import (
    APIError,
    DecryptionError,
    EncryptionError,
    ObjectKloudSDKError,
)

__all__ = [
    "ALGORITHM_AES_256_GCM_CHUNKED",
    "DEFAULT_CHUNK_SIZE_BYTES",
    "DEFAULT_PBKDF2_ITERATIONS",
    "APIError",
    "DecryptionError",
    "EncryptionEnvelope",
    "EncryptionError",
    "ObjectKloudClient",
    "ObjectKloudSDKError",
    "decrypt_bytes",
    "derive_key_from_passphrase",
    "encrypt_bytes",
    "encrypted_size_for_plaintext",
    "generate_key",
    "iter_decrypted_chunks",
    "iter_encrypted_file",
]
