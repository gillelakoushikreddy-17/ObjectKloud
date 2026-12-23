"""Tests for the ObjectKloud Python SDK CLI."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.main import create_app
from objectkloud_sdk import ObjectKloudClient
from objectkloud_sdk.cli import main as cli_main


def test_cli_end_to_end_encrypted_upload_and_download(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify CLI subcommands work end-to-end with zero-knowledge encryption."""
    settings = Settings(
        _env_file=None,
        app_env=AppEnvironment.TESTING,
        log_level=LogLevel.WARNING,
        log_format=LogFormat.CONSOLE,
        secret_key="cli-test-secret-key-with-plenty-of-entropy-12345",
        embeddeddb_path=tmp_path / "db",
        storage_path=tmp_path / "segments",
        admin_usernames="cliuser",
        require_email_verification=False,
    )
    app = create_app(settings)
    src = tmp_path / "secret.txt"
    dst = tmp_path / "out.txt"
    src.write_bytes(b"zero-knowledge cli payload")

    with TestClient(app) as http_client:
        sdk = ObjectKloudClient(client=http_client)

        assert (
            cli_main(["register", "--username", "cliuser", "--password", "strongpass1"], client=sdk)
            == 0
        )
        capsys.readouterr()

        assert (
            cli_main(["login", "--username", "cliuser", "--password", "strongpass1"], client=sdk)
            == 0
        )
        capsys.readouterr()

        assert cli_main(["create-bucket", "cli-vault"], client=sdk) == 0
        capsys.readouterr()

        assert cli_main(["buckets"], client=sdk) == 0
        assert "cli-vault" in capsys.readouterr().out

        assert (
            cli_main(
                [
                    "upload",
                    "cli-vault",
                    "notes/secret.txt",
                    str(src),
                    "--passphrase",
                    "cli-pass-123",
                ],
                client=sdk,
            )
            == 0
        )
        uploaded = json.loads(capsys.readouterr().out)
        assert uploaded["encryption"]["algorithm"] == "AES-256-GCM-CHUNKED-V1"

        assert cli_main(["ls", "cli-vault", "--prefix", "notes/"], client=sdk) == 0
        listed = json.loads(capsys.readouterr().out)
        assert listed["total"] == 1

        assert (
            cli_main(
                [
                    "download",
                    "cli-vault",
                    "notes/secret.txt",
                    str(dst),
                    "--passphrase",
                    "cli-pass-123",
                ],
                client=sdk,
            )
            == 0
        )
        capsys.readouterr()
        assert dst.read_bytes() == b"zero-knowledge cli payload"

        assert cli_main(["stats"], client=sdk) == 0
        capsys.readouterr()

        assert cli_main(["rm", "cli-vault", "notes/secret.txt"], client=sdk) == 0
        capsys.readouterr()

        assert cli_main(["compact", "--force"], client=sdk) == 0
        compacted = json.loads(capsys.readouterr().out)
        assert compacted["deleted_segments"] >= 1

        # Missing object returns exit code 1 with error on stderr.
        rc = cli_main(["download", "cli-vault", "missing.txt", str(dst)], client=sdk)
        assert rc == 1
        assert "error:" in capsys.readouterr().err
