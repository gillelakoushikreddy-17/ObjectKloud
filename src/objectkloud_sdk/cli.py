"""Command-line interface for ObjectKloud backed by the standalone Python SDK."""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from objectkloud_sdk.client import ObjectKloudClient
from objectkloud_sdk.exceptions import ObjectKloudSDKError


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="objectkloud",
        description=(
            "CLI client for ObjectKloud with optional zero-knowledge AES-256-GCM encryption."
        ),
    )
    parser.add_argument(
        "--url",
        default=os.environ.get("OBJECTKLOUD_URL", "http://127.0.0.1:8000"),
        help="ObjectKloud server base URL (default: $OBJECTKLOUD_URL or http://127.0.0.1:8000).",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("OBJECTKLOUD_TOKEN"),
        help="Bearer JWT token (default: $OBJECTKLOUD_TOKEN).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_reg = sub.add_parser("register", help="Register a new account.")
    p_reg.add_argument("--username", required=True)
    p_reg.add_argument("--email", default="")
    p_reg.add_argument("--password", required=True)

    p_verify = sub.add_parser("verify-email", help="Verify email with 6-digit OTP code.")
    p_verify.add_argument("--email", required=True)
    p_verify.add_argument("--code", required=True)

    p_resend = sub.add_parser("resend-code", help="Resend email verification OTP code.")
    p_resend.add_argument("--email", required=True)

    p_login = sub.add_parser("login", help="Sign in and print a Bearer JWT token.")
    p_login.add_argument("--username", required=True)
    p_login.add_argument("--password", required=True)

    sub.add_parser("buckets", help="List buckets owned by the authenticated user.")

    p_cb = sub.add_parser("create-bucket", help="Create a new storage bucket.")
    p_cb.add_argument("name")
    p_cb.add_argument("--visibility", choices=("private", "public_read"), default="private")

    p_vis = sub.add_parser("set-visibility", help="Change bucket visibility.")
    p_vis.add_argument("name")
    p_vis.add_argument("visibility", choices=("private", "public_read"))

    p_ls = sub.add_parser("ls", help="List objects in a bucket.")
    p_ls.add_argument("bucket")
    p_ls.add_argument("--prefix", default=None)
    p_ls.add_argument("--limit", type=int, default=100)

    p_up = sub.add_parser("upload", help="Upload a local file (optionally encrypted locally).")
    p_up.add_argument("bucket")
    p_up.add_argument("key")
    p_up.add_argument("file_path", type=Path)
    p_up.add_argument("--passphrase", default=None)
    p_up.add_argument("--content-type", default="application/octet-stream")

    p_dl = sub.add_parser("download", help="Download an object (decrypts if passphrase given).")
    p_dl.add_argument("bucket")
    p_dl.add_argument("key")
    p_dl.add_argument("dest_path", type=Path)
    p_dl.add_argument("--passphrase", default=None)

    p_rm = sub.add_parser("rm", help="Delete an object from a bucket.")
    p_rm.add_argument("bucket")
    p_rm.add_argument("key")

    sub.add_parser("stats", help="Display segment storage live vs. dead byte statistics.")

    p_cmp = sub.add_parser("compact", help="Compact fragmented disk segments.")
    p_cmp.add_argument("--force", action="store_true")

    return parser


def _dispatch(client: ObjectKloudClient, args: argparse.Namespace) -> Any:
    cmd = str(args.command)
    if cmd == "register":
        return client.register(args.username, args.password, email=args.email)
    if cmd == "verify-email":
        return client.verify_email(args.email, args.code)
    if cmd == "resend-code":
        return client.resend_verification(args.email)
    if cmd == "login":
        return client.login(args.username, args.password)
    if cmd == "buckets":
        return {"buckets": client.list_buckets()}
    if cmd == "create-bucket":
        return client.create_bucket(args.name, visibility=args.visibility)
    if cmd == "set-visibility":
        return client.update_bucket_visibility(args.name, args.visibility)
    if cmd == "ls":
        return client.list_objects(args.bucket, prefix=args.prefix, limit=args.limit)
    if cmd == "upload":
        return client.upload_file(
            args.bucket,
            args.key,
            args.file_path,
            passphrase=args.passphrase,
            content_type=args.content_type,
        )
    if cmd == "download":
        path = client.download_file(
            args.bucket,
            args.key,
            args.dest_path,
            passphrase=args.passphrase,
        )
        return {"downloaded_to": str(path)}
    if cmd == "rm":
        client.delete_object(args.bucket, args.key)
        return {"deleted": args.key, "bucket": args.bucket}
    if cmd == "stats":
        return client.get_storage_stats()
    if cmd == "compact":
        return client.compact_storage(force=bool(args.force))
    raise ValueError(f"Unsupported command: {cmd}")


def main(
    argv: Sequence[str] | None = None,
    *,
    client: ObjectKloudClient | None = None,
) -> int:
    """Parse CLI arguments, execute the requested SDK operation, and print JSON."""
    parser = _build_parser()
    args = parser.parse_args(argv)
    owned = client is None
    active_client = client or ObjectKloudClient(base_url=args.url, access_token=args.token)
    try:
        result = _dispatch(active_client, args)
    except (ObjectKloudSDKError, OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    finally:
        if owned:
            active_client.close()

    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
