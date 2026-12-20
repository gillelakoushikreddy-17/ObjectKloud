"""Append-only local disk segment storage for streaming object payloads."""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import BinaryIO

from objectkloud.application.objects import SegmentWriteReceipt
from objectkloud.core.exceptions import ObjectKloudError

_SEGMENT_FILE_RE = re.compile(r"^segment-(\d{6,})\.dat$")


def _segment_filename(segment_id: int) -> str:
    return f"segment-{segment_id:06d}.dat"


class _LocalSegmentWriteSession:
    """Active write handle streaming chunks directly into a single segment file."""

    def __init__(
        self,
        *,
        storage: LocalSegmentStorage,
        segment_id: int,
        file_obj: BinaryIO,
        start_offset: int,
    ) -> None:
        self._storage = storage
        self._segment_id = segment_id
        self._file = file_obj
        self._start_offset = start_offset
        self._bytes_written = 0
        self._hasher = hashlib.sha256()
        self._closed = False

    def write_chunk(self, chunk: bytes) -> None:
        """Append chunk bytes sequentially to disk and update streaming SHA-256."""
        if self._closed:
            raise RuntimeError("Cannot write to a closed segment session.")
        if not chunk:
            return
        self._file.write(chunk)
        self._hasher.update(chunk)
        self._bytes_written += len(chunk)

    def commit(self) -> SegmentWriteReceipt:
        """Flush and fsync segment data before returning physical pointer and digest."""
        if self._closed:
            raise RuntimeError("Segment write session already closed.")
        try:
            self._file.flush()
            os.fsync(self._file.fileno())
            return SegmentWriteReceipt(
                segment_id=self._segment_id,
                offset=self._start_offset,
                length=self._bytes_written,
                sha256=self._hasher.hexdigest(),
            )
        finally:
            self._closed = True
            self._file.close()
            self._storage._release_segment(self._segment_id)

    def abort(self) -> None:
        """Truncate partial bytes written during this failed session and release lock."""
        if self._closed:
            return
        try:
            self._file.seek(self._start_offset)
            self._file.truncate(self._start_offset)
            self._file.flush()
        finally:
            self._closed = True
            self._file.close()
            self._storage._release_segment(self._segment_id)


class LocalSegmentStorage:
    """Manages append-only segment files in STORAGE_PATH with concurrent write safety."""

    def __init__(self, storage_path: Path, *, max_segment_size_bytes: int) -> None:
        if max_segment_size_bytes <= 0:
            raise ValueError("max_segment_size_bytes must be positive.")
        self._storage_path = storage_path.resolve()
        self._max_segment_size_bytes = max_segment_size_bytes
        self._pool_lock = threading.Lock()
        self._busy_segments: set[int] = set()

    @property
    def storage_path(self) -> Path:
        """Return the resolved segment directory path."""
        return self._storage_path

    def segment_path(self, segment_id: int) -> Path:
        """Return the file path for segment_id."""
        return self._storage_path / _segment_filename(segment_id)

    def _release_segment(self, segment_id: int) -> None:
        with self._pool_lock:
            self._busy_segments.discard(segment_id)

    def _discover_segment_ids(self) -> list[int]:
        if not self._storage_path.exists():
            return []
        ids: list[int] = []
        for entry in self._storage_path.iterdir():
            if not entry.is_file():
                continue
            match = _SEGMENT_FILE_RE.fullmatch(entry.name)
            if match is not None:
                ids.append(int(match.group(1)))
        return sorted(ids)

    def begin_write(self) -> _LocalSegmentWriteSession:
        """Pick an idle segment under max size (or create a new one) and open write handle."""
        self._storage_path.mkdir(parents=True, exist_ok=True)
        with self._pool_lock:
            existing_ids = self._discover_segment_ids()
            chosen_id: int | None = None
            for seg_id in existing_ids:
                if seg_id in self._busy_segments:
                    continue
                if self.segment_path(seg_id).stat().st_size < self._max_segment_size_bytes:
                    chosen_id = seg_id
                    break

            if chosen_id is None:
                highest = max(set(existing_ids) | self._busy_segments, default=0)
                chosen_id = highest + 1

            self._busy_segments.add(chosen_id)

        target_path = self.segment_path(chosen_id)
        try:
            file_obj: BinaryIO = (
                target_path.open("r+b") if target_path.exists() else target_path.open("w+b")
            )
            file_obj.seek(0, os.SEEK_END)
            start_offset = file_obj.tell()
            return _LocalSegmentWriteSession(
                storage=self,
                segment_id=chosen_id,
                file_obj=file_obj,
                start_offset=start_offset,
            )
        except Exception:
            self._release_segment(chosen_id)
            raise

    def iter_range(
        self,
        *,
        segment_id: int,
        offset: int,
        length: int,
        chunk_size: int = 65536,
    ) -> Iterator[bytes]:
        """Stream exactly length bytes from segment_id starting at offset."""
        if offset < 0 or length < 0 or chunk_size <= 0:
            raise ValueError("offset, length must be non-negative and chunk_size positive.")
        if length == 0:
            return

        path = self.segment_path(segment_id)
        if not path.is_file():
            raise ObjectKloudError(
                f"Segment file for segment {segment_id} is missing.",
                code="storage_corrupt",
            )

        with path.open("rb") as file_obj:
            file_obj.seek(offset)
            remaining = length
            while remaining > 0:
                to_read = min(chunk_size, remaining)
                data = file_obj.read(to_read)
                if not data:
                    raise ObjectKloudError(
                        "Segment payload truncated or missing bytes.",
                        code="storage_corrupt",
                    )
                remaining -= len(data)
                yield data

    def verify_integrity(
        self,
        *,
        segment_id: int,
        offset: int,
        length: int,
        expected_sha256: str,
    ) -> bool:
        """Compute streaming SHA-256 over the stored range and verify in constant time."""
        hasher = hashlib.sha256()
        for chunk in self.iter_range(segment_id=segment_id, offset=offset, length=length):
            hasher.update(chunk)
        return hmac.compare_digest(hasher.hexdigest(), expected_sha256)
