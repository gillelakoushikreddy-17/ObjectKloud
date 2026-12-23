"""End-to-end zero-knowledge integration tests using ObjectKloudClient SDK."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.main import create_app
from objectkloud_sdk import APIError, DecryptionError, ObjectKloudClient, generate_key


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="sdk-integration-secret-key-with-long-entropy-value",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        segment_max_size_mb=10,
        admin_usernames="zk-user",
        require_email_verification=False,
    )


def test_sdk_zero_knowledge_single_put_and_multipart_file_roundtrip(tmp_path: Path) -> None:
    """Verify SDK encrypts before upload, server stays blind, and multipart files decrypt."""
    app = create_app(_make_settings(tmp_path))

    with TestClient(app) as http_client:
        sdk = ObjectKloudClient(client=http_client)
        sdk.register("zk-user", "strong-password-123")
        sdk.login("zk-user", "strong-password-123")
        sdk.create_bucket("zk-vault")

        # 1. Plain unencrypted upload works side-by-side.
        sdk.upload_bytes("zk-vault", "public/readme.txt", b"hello plain s3")
        assert sdk.download_bytes("zk-vault", "public/readme.txt") == b"hello plain s3"

        # 2. Zero-knowledge single PUT upload with passphrase.
        secret_doc = b"PATIENT_DIAGNOSIS_TOP_SECRET_CONFIDENTIAL_PAYLOAD"
        put_meta = sdk.upload_bytes(
            "zk-vault",
            "medical/report.txt",
            secret_doc,
            passphrase="my-device-master-passphrase",
            pbkdf2_iterations=1000,
        )
        assert put_meta["encryption"]["algorithm"] == "AES-256-GCM-CHUNKED-V1"
        assert "key" not in put_meta["encryption"]

        # Verify raw disk segment NEVER contains the plaintext secret bytes!
        seg_files = list((tmp_path / "segments").glob("segment-*.dat"))
        assert seg_files
        raw_disk_bytes = b"".join(path.read_bytes() for path in seg_files)
        assert b"TOP_SECRET_CONFIDENTIAL" not in raw_disk_bytes

        head = sdk.head_object("zk-vault", "medical/report.txt")
        assert head["encryption"]["algorithm"] == "AES-256-GCM-CHUNKED-V1"

        assert (
            sdk.download_bytes(
                "zk-vault",
                "medical/report.txt",
                passphrase="my-device-master-passphrase",
            )
            == secret_doc
        )
        with pytest.raises(DecryptionError):
            sdk.download_bytes("zk-vault", "medical/report.txt", passphrase="wrong-passphrase")

        # 3. Encrypted Multipart file upload + compaction + streaming decrypt to disk.
        src_file = tmp_path / "large_secret.bin"
        raw_file_data = os.urandom(150_000)
        src_file.write_bytes(raw_file_data)
        raw_key = generate_key()

        mp_meta = sdk.upload_file(
            "zk-vault",
            "backups/large_secret.bin",
            src_file,
            key_bytes=raw_key,
            chunk_size=16_384,
            multipart_threshold_bytes=40_000,
            part_size_bytes=45_000,
        )
        assert mp_meta["part_count"] >= 3
        assert mp_meta["encryption"]["kdf"] == "RAW-KEY"

        # Compact segments and verify encrypted multipart object still decrypts cleanly.
        sdk.delete_object("zk-vault", "public/readme.txt")
        sdk.compact_storage(force=True)

        dest_file = tmp_path / "downloaded_secret.bin"
        sdk.download_file("zk-vault", "backups/large_secret.bin", dest_file, key_bytes=raw_key)
        assert dest_file.read_bytes() == raw_file_data

        # 4. Server rejects client attempts to send secret keys in encryption headers.
        bad_put = http_client.put(
            "/api/v1/buckets/zk-vault/objects/bad.bin",
            headers={
                "Authorization": f"Bearer {sdk.access_token}",
                "X-ObjectKloud-Encryption": '{"algorithm":"AES","key":"do-not-send"}',
            },
            content=b"payload",
        )
        assert bad_put.status_code == 422

        # Bad upload via SDK raises structured APIError.
        with pytest.raises(APIError) as exc_info:
            sdk.download_bytes("zk-vault", "does-not-exist.bin")
        assert exc_info.value.status_code == 404
