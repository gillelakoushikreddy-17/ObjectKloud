"""Standalone Python client SDK for ObjectKloud with zero-knowledge AES-256-GCM."""

from __future__ import annotations

import contextlib
import io
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any, BinaryIO
from urllib.parse import quote

import httpx

from objectkloud_sdk.crypto import (
    DEFAULT_CHUNK_SIZE_BYTES,
    DEFAULT_PBKDF2_ITERATIONS,
    EncryptionEnvelope,
    encrypted_size_for_plaintext,
    iter_decrypted_chunks,
    iter_encrypted_file,
)
from objectkloud_sdk.exceptions import APIError, DecryptionError, EncryptionError

DEFAULT_MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024  # 16 MiB
DEFAULT_MULTIPART_PART_SIZE_BYTES = 8 * 1024 * 1024  # 8 MiB
_RAW_READ_CHUNK_BYTES = 65536


def _iter_raw_file(
    file_obj: BinaryIO, *, chunk_size: int = _RAW_READ_CHUNK_BYTES
) -> Iterator[bytes]:
    while True:
        chunk = file_obj.read(chunk_size)
        if not chunk:
            break
        yield chunk


def _iter_part_batches(chunks: Iterator[bytes], *, part_size_bytes: int) -> Iterator[bytes]:
    if part_size_bytes <= 0:
        raise ValueError("part_size_bytes must be positive.")
    buffer = bytearray()
    for chunk in chunks:
        if not chunk:
            continue
        buffer.extend(chunk)
        while len(buffer) >= part_size_bytes:
            yield bytes(buffer[:part_size_bytes])
            del buffer[:part_size_bytes]
    if buffer:
        yield bytes(buffer)


def _encode_object_key(key: str) -> str:
    return "/".join(quote(segment, safe="") for segment in key.split("/"))


class ObjectKloudClient:
    """High-level Python SDK client for ObjectKloud REST APIs and client-side encryption."""

    def __init__(
        self,
        base_url: str = "http://127.0.0.1:8000",
        *,
        api_prefix: str = "/api/v1",
        access_token: str | None = None,
        timeout: float = 60.0,
        client: httpx.Client | None = None,
    ) -> None:
        self._api_prefix = api_prefix.rstrip("/")
        self._access_token = access_token
        self._owns_client = client is None
        self._client = client or httpx.Client(base_url=base_url.rstrip("/"), timeout=timeout)

    def __enter__(self) -> ObjectKloudClient:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()

    def close(self) -> None:
        """Close the underlying HTTP transport if owned by this SDK instance."""
        if self._owns_client:
            self._client.close()

    @property
    def access_token(self) -> str | None:
        """Return the active Bearer JWT token stored in memory."""
        return self._access_token

    def _url(self, path: str) -> str:
        clean = path if path.startswith("/") else f"/{path}"
        return f"{self._api_prefix}{clean}"

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers: dict[str, str] = {}
        if self._access_token is not None:
            headers["Authorization"] = f"Bearer {self._access_token}"
        if extra:
            headers.update(extra)
        return headers

    @staticmethod
    def _raise_for_error(response: httpx.Response) -> None:
        if response.status_code < 400:
            return
        response.read()
        code = f"http_{response.status_code}"
        message = response.text or f"HTTP {response.status_code}"
        details: Any = None
        try:
            body = response.json()
        except ValueError:
            body = None
        if isinstance(body, dict) and isinstance(body.get("error"), dict):
            err = body["error"]
            code = str(err.get("code", code))
            message = str(err.get("message", message))
            details = err.get("details")
        raise APIError(
            message,
            status_code=response.status_code,
            code=code,
            details=details,
        )

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        resp = self._client.request(
            method,
            self._url(path),
            headers=self._headers(),
            json=json_body,
            params=params,
        )
        self._raise_for_error(resp)
        if not resp.content:
            return {}
        data = resp.json()
        if not isinstance(data, dict):
            raise APIError(
                "Expected JSON object response from server.",
                status_code=resp.status_code,
                code="invalid_response",
            )
        return data

    # --- Identity & Auth ---

    def register(self, username: str, password: str, *, email: str = "") -> dict[str, Any]:
        """Register a new ObjectKloud user account."""
        return self._request_json(
            "POST",
            "/auth/register",
            json_body={"username": username, "email": email, "password": password},
        )

    def verify_email(self, email: str, code: str) -> dict[str, Any]:
        """Verify an account email address with its 6-digit OTP code."""
        return self._request_json(
            "POST",
            "/auth/verify-email",
            json_body={"email": email, "code": code},
        )

    def resend_verification(self, email: str) -> dict[str, Any]:
        """Request a fresh 6-digit email verification code."""
        return self._request_json(
            "POST",
            "/auth/resend-verification",
            json_body={"email": email},
        )

    def login(self, username: str, password: str) -> dict[str, Any]:
        """Authenticate and store the returned Bearer JWT on this client."""
        data = self._request_json(
            "POST",
            "/auth/login",
            json_body={"username": username, "password": password},
        )
        token = data.get("access_token")
        if isinstance(token, str) and token:
            self._access_token = token
        return data

    def me(self) -> dict[str, Any]:
        """Return the authenticated caller's profile and storage quota metrics."""
        return self._request_json("GET", "/auth/me")

    # --- Buckets ---

    def create_bucket(self, name: str, *, visibility: str = "private") -> dict[str, Any]:
        """Create a new storage bucket owned by the authenticated caller."""
        return self._request_json(
            "POST",
            "/buckets",
            json_body={"name": name, "visibility": visibility},
        )

    def list_buckets(self) -> list[dict[str, Any]]:
        """List all buckets owned by the authenticated caller."""
        data = self._request_json("GET", "/buckets")
        buckets = data.get("buckets", [])
        return list(buckets) if isinstance(buckets, list) else []

    def get_bucket(self, name: str) -> dict[str, Any]:
        """Retrieve metadata for a single accessible bucket."""
        return self._request_json("GET", f"/buckets/{quote(name, safe='')}")

    def update_bucket_visibility(self, name: str, visibility: str) -> dict[str, Any]:
        """Toggle an owned bucket between 'private' and 'public_read'."""
        return self._request_json(
            "PATCH",
            f"/buckets/{quote(name, safe='')}",
            json_body={"visibility": visibility},
        )

    def delete_bucket(self, name: str) -> None:
        """Delete an empty bucket owned by the caller."""
        self._request_json("DELETE", f"/buckets/{quote(name, safe='')}")

    # --- Objects (with optional zero-knowledge client-side AES-256-GCM) ---

    def upload_bytes(
        self,
        bucket: str,
        key: str,
        data: bytes,
        *,
        passphrase: str | None = None,
        key_bytes: bytes | None = None,
        content_type: str = "application/octet-stream",
        chunk_size: int = DEFAULT_CHUNK_SIZE_BYTES,
        pbkdf2_iterations: int = DEFAULT_PBKDF2_ITERATIONS,
        multipart_threshold_bytes: int = DEFAULT_MULTIPART_THRESHOLD_BYTES,
        part_size_bytes: int = DEFAULT_MULTIPART_PART_SIZE_BYTES,
    ) -> dict[str, Any]:
        """Upload raw bytes (optionally encrypted locally with AES-256-GCM)."""
        return self._upload_binary(
            bucket=bucket,
            key=key,
            file_obj=io.BytesIO(data),
            plaintext_size=len(data),
            passphrase=passphrase,
            key_bytes=key_bytes,
            content_type=content_type,
            chunk_size=chunk_size,
            pbkdf2_iterations=pbkdf2_iterations,
            multipart_threshold_bytes=multipart_threshold_bytes,
            part_size_bytes=part_size_bytes,
        )

    def upload_file(
        self,
        bucket: str,
        key: str,
        file_path: str | Path,
        *,
        passphrase: str | None = None,
        key_bytes: bytes | None = None,
        content_type: str = "application/octet-stream",
        chunk_size: int = DEFAULT_CHUNK_SIZE_BYTES,
        pbkdf2_iterations: int = DEFAULT_PBKDF2_ITERATIONS,
        multipart_threshold_bytes: int = DEFAULT_MULTIPART_THRESHOLD_BYTES,
        part_size_bytes: int = DEFAULT_MULTIPART_PART_SIZE_BYTES,
    ) -> dict[str, Any]:
        """Stream-upload a file from disk (single PUT or automatic multipart, optional CSE)."""
        resolved = Path(file_path)
        plaintext_size = resolved.stat().st_size
        with resolved.open("rb") as handle:
            return self._upload_binary(
                bucket=bucket,
                key=key,
                file_obj=handle,
                plaintext_size=plaintext_size,
                passphrase=passphrase,
                key_bytes=key_bytes,
                content_type=content_type,
                chunk_size=chunk_size,
                pbkdf2_iterations=pbkdf2_iterations,
                multipart_threshold_bytes=multipart_threshold_bytes,
                part_size_bytes=part_size_bytes,
            )

    def _upload_binary(
        self,
        *,
        bucket: str,
        key: str,
        file_obj: BinaryIO,
        plaintext_size: int,
        passphrase: str | None,
        key_bytes: bytes | None,
        content_type: str,
        chunk_size: int,
        pbkdf2_iterations: int,
        multipart_threshold_bytes: int,
        part_size_bytes: int,
    ) -> dict[str, Any]:
        encrypt_enabled = passphrase is not None or key_bytes is not None
        encryption_meta: dict[str, str] | None = None

        if encrypt_enabled:
            if passphrase is not None and key_bytes is not None:
                raise EncryptionError("Provide only one of 'passphrase' or 'key_bytes'.")
            envelope = EncryptionEnvelope.create(
                passphrase=passphrase,
                key_bytes=key_bytes,
                chunk_size=chunk_size,
                iterations=pbkdf2_iterations,
            )
            encryption_meta = envelope.metadata
            wire_size = encrypted_size_for_plaintext(plaintext_size, chunk_size=chunk_size)
            wire_chunks = iter_encrypted_file(file_obj, envelope)
        else:
            wire_size = plaintext_size
            wire_chunks = _iter_raw_file(file_obj)

        if wire_size <= multipart_threshold_bytes:
            extra_headers: dict[str, str] = {
                "Content-Type": content_type,
                "Content-Length": str(wire_size),
            }
            if encryption_meta is not None:
                extra_headers["X-ObjectKloud-Encryption"] = json.dumps(
                    encryption_meta,
                    separators=(",", ":"),
                    sort_keys=True,
                )
            resp = self._client.put(
                self._url(f"/buckets/{quote(bucket, safe='')}/objects/{_encode_object_key(key)}"),
                headers=self._headers(extra_headers),
                content=wire_chunks,
            )
            self._raise_for_error(resp)
            data = resp.json()
            assert isinstance(data, dict)
            return data

        return self._upload_multipart(
            bucket=bucket,
            key=key,
            content_type=content_type,
            encryption_meta=encryption_meta,
            wire_chunks=wire_chunks,
            part_size_bytes=part_size_bytes,
        )

    def _upload_multipart(
        self,
        *,
        bucket: str,
        key: str,
        content_type: str,
        encryption_meta: dict[str, str] | None,
        wire_chunks: Iterator[bytes],
        part_size_bytes: int,
    ) -> dict[str, Any]:
        encoded_bucket = quote(bucket, safe="")
        init_payload: dict[str, Any] = {
            "key": key,
            "content_type": content_type,
        }
        if encryption_meta is not None:
            init_payload["encryption"] = encryption_meta

        session = self._request_json(
            "POST",
            f"/buckets/{encoded_bucket}/uploads",
            json_body=init_payload,
        )
        upload_id = str(session["upload_id"])
        completed_parts: list[dict[str, Any]] = []

        try:
            for part_number, part_bytes in enumerate(
                _iter_part_batches(wire_chunks, part_size_bytes=part_size_bytes),
                start=1,
            ):
                part_resp = self._client.put(
                    self._url(f"/buckets/{encoded_bucket}/uploads/{upload_id}/parts/{part_number}"),
                    headers=self._headers({"Content-Length": str(len(part_bytes))}),
                    content=part_bytes,
                )
                self._raise_for_error(part_resp)
                part_data = part_resp.json()
                completed_parts.append(
                    {
                        "part_number": part_number,
                        "etag": str(part_data["etag"]),
                    }
                )

            if not completed_parts:
                # 0-byte unencrypted upload uses a single empty part.
                part_resp = self._client.put(
                    self._url(f"/buckets/{encoded_bucket}/uploads/{upload_id}/parts/1"),
                    headers=self._headers({"Content-Length": "0"}),
                    content=b"",
                )
                self._raise_for_error(part_resp)
                part_data = part_resp.json()
                completed_parts.append({"part_number": 1, "etag": str(part_data["etag"])})

            return self._request_json(
                "POST",
                f"/buckets/{encoded_bucket}/uploads/{upload_id}/complete",
                json_body={"parts": completed_parts},
            )
        except Exception:
            with contextlib.suppress(Exception):
                self._request_json("DELETE", f"/buckets/{encoded_bucket}/uploads/{upload_id}")
            raise

    def download_bytes(
        self,
        bucket: str,
        key: str,
        *,
        passphrase: str | None = None,
        key_bytes: bytes | None = None,
    ) -> bytes:
        """Download an object to memory, transparently decrypting if encrypted."""
        out = io.BytesIO()
        self._download_to_writer(
            bucket=bucket,
            key=key,
            writer=out,
            passphrase=passphrase,
            key_bytes=key_bytes,
        )
        return out.getvalue()

    def download_file(
        self,
        bucket: str,
        key: str,
        dest_path: str | Path,
        *,
        passphrase: str | None = None,
        key_bytes: bytes | None = None,
    ) -> Path:
        """Stream-download an object to disk, transparently decrypting if encrypted."""
        target = Path(dest_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("wb") as handle:
            self._download_to_writer(
                bucket=bucket,
                key=key,
                writer=handle,
                passphrase=passphrase,
                key_bytes=key_bytes,
            )
        return target

    def _download_to_writer(
        self,
        *,
        bucket: str,
        key: str,
        writer: BinaryIO,
        passphrase: str | None,
        key_bytes: bytes | None,
    ) -> None:
        url = self._url(f"/buckets/{quote(bucket, safe='')}/objects/{_encode_object_key(key)}")
        with self._client.stream("GET", url, headers=self._headers()) as resp:
            self._raise_for_error(resp)
            raw_enc_header = resp.headers.get("x-objectkloud-encryption")
            if raw_enc_header is None:
                for chunk in resp.iter_bytes():
                    writer.write(chunk)
                return

            try:
                enc_meta = json.loads(raw_enc_header)
            except json.JSONDecodeError as exc:
                raise DecryptionError(
                    "Server returned invalid X-ObjectKloud-Encryption JSON."
                ) from exc
            if not isinstance(enc_meta, dict):
                raise DecryptionError("Server returned malformed encryption metadata.")

            envelope = EncryptionEnvelope.from_server_metadata(
                {str(k): str(v) for k, v in enc_meta.items()},
                passphrase=passphrase,
                key_bytes=key_bytes,
            )
            for plain_chunk in iter_decrypted_chunks(resp.iter_bytes(), envelope):
                writer.write(plain_chunk)

    def head_object(self, bucket: str, key: str) -> dict[str, Any]:
        """Fetch response headers (size, ETag, encryption metadata) for an object."""
        url = self._url(f"/buckets/{quote(bucket, safe='')}/objects/{_encode_object_key(key)}")
        resp = self._client.head(url, headers=self._headers())
        self._raise_for_error(resp)
        enc_raw = resp.headers.get("x-objectkloud-encryption")
        encryption = json.loads(enc_raw) if enc_raw else None
        return {
            "content_length": int(resp.headers["content-length"]),
            "content_type": resp.headers.get("content-type", "application/octet-stream"),
            "etag": resp.headers.get("etag", "").strip('"'),
            "object_id": int(resp.headers["x-objectkloud-object-id"]),
            "encryption": encryption,
        }

    def list_objects(
        self,
        bucket: str,
        *,
        prefix: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        """List objects stored in a bucket with optional prefix and pagination."""
        params: dict[str, Any] = {"limit": limit, "offset": offset}
        if prefix is not None:
            params["prefix"] = prefix
        return self._request_json(
            "GET",
            f"/buckets/{quote(bucket, safe='')}/objects",
            params=params,
        )

    def delete_object(self, bucket: str, key: str) -> None:
        """Delete an object from a bucket."""
        self._request_json(
            "DELETE",
            f"/buckets/{quote(bucket, safe='')}/objects/{_encode_object_key(key)}",
        )

    # --- Segment Storage Maintenance ---

    def get_storage_stats(self) -> dict[str, Any]:
        """Fetch per-segment live vs. dead byte statistics."""
        return self._request_json("GET", "/system/storage/stats")

    def compact_storage(
        self,
        *,
        force: bool = False,
        min_dead_ratio: float | None = None,
    ) -> dict[str, Any]:
        """Trigger server segment compaction to reclaim dead bytes."""
        payload: dict[str, Any] = {"force": force}
        if min_dead_ratio is not None:
            payload["min_dead_ratio"] = min_dead_ratio
        return self._request_json("POST", "/system/storage/compact", json_body=payload)
