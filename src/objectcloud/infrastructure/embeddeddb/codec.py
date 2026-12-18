"""Serialization and 64-bit key hashing helpers for EmbeddedDB adapters."""

from __future__ import annotations

import hashlib
import json
from typing import Any

from embeddeddb import Tree

from objectcloud.core.exceptions import ObjectCloudError

MIN_INT64 = -(2**63)
MAX_INT64 = 2**63 - 1


def encode_json(payload: Any) -> bytes:
    """Serialize a JSON-compatible value into compact UTF-8 bytes."""
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def decode_json(raw: bytes) -> Any:
    """Deserialize UTF-8 JSON bytes read from EmbeddedDB."""
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ObjectCloudError(
            "Corrupt JSON payload encountered in EmbeddedDB.",
            code="storage_corrupt",
        ) from exc


def bucket_key_for(text: str) -> int:
    """Compute a deterministic signed 64-bit integer key for a string identifier."""
    digest = hashlib.blake2b(text.encode("utf-8"), digest_size=8).digest()
    return int.from_bytes(digest, byteorder="big", signed=True)


def read_bucket(tree: Tree, bkey: int) -> list[dict[str, Any]]:
    """Read a collision-safe bucket list stored at bkey inside an EmbeddedDB Tree."""
    raw = tree.get(bkey)
    if raw is None:
        return []
    decoded = decode_json(raw)
    if not isinstance(decoded, list):
        raise ObjectCloudError(
            "Corrupt index bucket encountered in EmbeddedDB.",
            code="storage_corrupt",
        )
    return decoded


def write_bucket(tree: Tree, bkey: int, entries: list[dict[str, Any]]) -> None:
    """Persist or prune a collision-safe bucket list inside an EmbeddedDB Tree."""
    if not entries:
        tree.delete(bkey)
    else:
        tree.put(bkey, encode_json(entries))
