"""Application-layer segment usage inspection and crash-safe compaction service."""

from __future__ import annotations

from dataclasses import dataclass

from objectkloud.application.multipart import MultipartRepository
from objectkloud.application.objects import ObjectRepository, SegmentInfo, SegmentStorage
from objectkloud.core.exceptions import ValidationError
from objectkloud.domain.multipart import MultipartPart, MultipartUpload
from objectkloud.domain.objects import ObjectExtent, ObjectMetadata


def _merge_interval_bytes(spans: list[tuple[int, int]], *, max_size: int) -> int:
    """Compute unique clamped byte coverage across possibly overlapping (offset, length) spans."""
    intervals: list[tuple[int, int]] = []
    for offset, length in spans:
        if length <= 0 or offset >= max_size:
            continue
        start = max(0, offset)
        end = min(max_size, offset + length)
        if end > start:
            intervals.append((start, end))

    if not intervals:
        return 0

    intervals.sort()
    merged_start, merged_end = intervals[0]
    total = 0
    for start, end in intervals[1:]:
        if start <= merged_end:
            merged_end = max(merged_end, end)
        else:
            total += merged_end - merged_start
            merged_start, merged_end = start, end
    total += merged_end - merged_start
    return total


@dataclass(frozen=True, slots=True)
class SegmentUsageReport:
    """Live vs. dead byte breakdown for a single physical segment file."""

    segment_id: int
    file_bytes: int
    live_bytes: int
    dead_bytes: int
    fragmentation_ratio: float
    is_busy: bool
    eligible_for_compaction: bool


@dataclass(frozen=True, slots=True)
class StorageStatsResult:
    """Aggregated segment fragmentation report across STORAGE_PATH."""

    total_segments: int
    total_file_bytes: int
    total_live_bytes: int
    total_dead_bytes: int
    segments: list[SegmentUsageReport]


@dataclass(frozen=True, slots=True)
class CompactionResult:
    """Summary of a completed segment compaction pass."""

    compacted_segments: int
    deleted_segments: int
    reclaimed_bytes: int
    rewritten_bytes: int
    updated_objects: int
    updated_multipart_parts: int
    new_segment_ids: list[int]


@dataclass(frozen=True, slots=True)
class _LiveIndex:
    objects_by_seg: dict[int, list[ObjectMetadata]]
    parts_by_seg: dict[int, list[tuple[MultipartUpload, MultipartPart]]]
    spans_by_seg: dict[int, list[tuple[int, int]]]


class CompactionService:
    """Inspects dead segment bytes and rewrites fragmented segments atomically."""

    def __init__(
        self,
        *,
        object_repo: ObjectRepository,
        multipart_repo: MultipartRepository,
        segment_storage: SegmentStorage,
        min_dead_ratio: float = 0.25,
        stream_chunk_size_bytes: int = 65536,
    ) -> None:
        self._object_repo = object_repo
        self._multipart_repo = multipart_repo
        self._segment_storage = segment_storage
        self._min_dead_ratio = min_dead_ratio
        self._stream_chunk_size_bytes = stream_chunk_size_bytes

    def _collect_live_index(self) -> _LiveIndex:
        objects_by_seg: dict[int, list[ObjectMetadata]] = {}
        parts_by_seg: dict[int, list[tuple[MultipartUpload, MultipartPart]]] = {}
        spans_by_seg: dict[int, list[tuple[int, int]]] = {}

        for obj in self._object_repo.list_all():
            seen_segments: set[int] = set()
            for extent in obj.extents():
                if extent.length <= 0:
                    continue
                spans_by_seg.setdefault(extent.segment_id, []).append(
                    (extent.offset, extent.length)
                )
                if extent.segment_id not in seen_segments:
                    objects_by_seg.setdefault(extent.segment_id, []).append(obj)
                    seen_segments.add(extent.segment_id)

        for upload in self._multipart_repo.list_all():
            for part in upload.parts:
                if part.length <= 0:
                    continue
                spans_by_seg.setdefault(part.segment_id, []).append((part.offset, part.length))
                parts_by_seg.setdefault(part.segment_id, []).append((upload, part))

        return _LiveIndex(
            objects_by_seg=objects_by_seg,
            parts_by_seg=parts_by_seg,
            spans_by_seg=spans_by_seg,
        )

    @staticmethod
    def _build_segment_report(
        seg: SegmentInfo,
        spans: list[tuple[int, int]],
        *,
        threshold: float,
    ) -> SegmentUsageReport:
        live_bytes = _merge_interval_bytes(spans, max_size=seg.size_bytes)
        dead_bytes = max(0, seg.size_bytes - live_bytes)
        ratio = (dead_bytes / seg.size_bytes) if seg.size_bytes > 0 else 0.0
        eligible = not seg.is_busy and (
            seg.size_bytes == 0 or (dead_bytes > 0 and ratio >= threshold)
        )
        return SegmentUsageReport(
            segment_id=seg.segment_id,
            file_bytes=seg.size_bytes,
            live_bytes=live_bytes,
            dead_bytes=dead_bytes,
            fragmentation_ratio=round(ratio, 4),
            is_busy=seg.is_busy,
            eligible_for_compaction=eligible,
        )

    def get_storage_stats(self, *, min_dead_ratio: float | None = None) -> StorageStatsResult:
        """Compute per-segment and total dead-space statistics without modifying disk."""
        threshold = self._resolve_threshold(min_dead_ratio)
        live = self._collect_live_index()
        segments = self._segment_storage.list_segments()

        reports = [
            self._build_segment_report(
                seg,
                live.spans_by_seg.get(seg.segment_id, []),
                threshold=threshold,
            )
            for seg in segments
        ]
        return StorageStatsResult(
            total_segments=len(reports),
            total_file_bytes=sum(report.file_bytes for report in reports),
            total_live_bytes=sum(report.live_bytes for report in reports),
            total_dead_bytes=sum(report.dead_bytes for report in reports),
            segments=reports,
        )

    def _resolve_threshold(self, min_dead_ratio: float | None) -> float:
        threshold = self._min_dead_ratio if min_dead_ratio is None else min_dead_ratio
        if threshold < 0.0 or threshold > 1.0:
            raise ValidationError("min_dead_ratio must be between 0.0 and 1.0.")
        return threshold

    def _copy_extents_to_new_segment(
        self,
        *,
        source_segment_id: int,
        extents_to_copy: list[ObjectExtent],
    ) -> tuple[int, dict[ObjectExtent, ObjectExtent], int]:
        session = self._segment_storage.begin_write(force_new=True)
        new_segment_id = session.segment_id
        extent_map: dict[ObjectExtent, ObjectExtent] = {}
        rewritten_bytes = 0
        try:
            for ext in extents_to_copy:
                if ext in extent_map:
                    continue
                target_offset = session.current_offset
                for chunk in self._segment_storage.iter_range(
                    segment_id=source_segment_id,
                    offset=ext.offset,
                    length=ext.length,
                    chunk_size=self._stream_chunk_size_bytes,
                ):
                    session.write_chunk(chunk)
                extent_map[ext] = ObjectExtent(
                    segment_id=new_segment_id,
                    offset=target_offset,
                    length=ext.length,
                )
                rewritten_bytes += ext.length
            session.commit()
            return new_segment_id, extent_map, rewritten_bytes
        except Exception:
            session.abort()
            raise

    def compact(
        self,
        *,
        force: bool = False,
        min_dead_ratio: float | None = None,
    ) -> CompactionResult:
        """Compact eligible fragmented segments, swap metadata atomically, and unlink old files."""
        threshold = self._resolve_threshold(min_dead_ratio)
        initial_live = self._collect_live_index()
        segments = self._segment_storage.list_segments()

        compacted_segments = 0
        deleted_segments = 0
        reclaimed_bytes = 0
        rewritten_bytes = 0
        updated_objects = 0
        updated_multipart_parts = 0
        new_segment_ids: list[int] = []

        for seg in segments:
            report = self._build_segment_report(
                seg,
                initial_live.spans_by_seg.get(seg.segment_id, []),
                threshold=threshold,
            )
            if report.is_busy:
                continue
            if not force and not report.eligible_for_compaction:
                continue
            if force and report.file_bytes > 0 and report.dead_bytes == 0:
                continue

            if not self._segment_storage.try_acquire_segment_exclusive(seg.segment_id):
                continue

            deleted_old = False
            try:
                # Re-collect under exclusive segment lock so recent commits are never missed.
                fresh_live = self._collect_live_index()
                live_objs = fresh_live.objects_by_seg.get(seg.segment_id, [])
                live_parts = fresh_live.parts_by_seg.get(seg.segment_id, [])

                if not live_objs and not live_parts:
                    reclaimed = self._segment_storage.delete_segment(seg.segment_id)
                    deleted_old = True
                    deleted_segments += 1
                    reclaimed_bytes += reclaimed
                    continue

                extents_to_copy: list[ObjectExtent] = []
                for obj in live_objs:
                    for ext in obj.extents():
                        if ext.segment_id == seg.segment_id and ext.length > 0:
                            extents_to_copy.append(ext)
                for _, part in live_parts:
                    ext = part.to_extent()
                    if ext.segment_id == seg.segment_id and ext.length > 0:
                        extents_to_copy.append(ext)

                new_seg_id, extent_map, copied_bytes = self._copy_extents_to_new_segment(
                    source_segment_id=seg.segment_id,
                    extents_to_copy=extents_to_copy,
                )

                object_updates: dict[
                    int, tuple[tuple[ObjectExtent, ...], tuple[ObjectExtent, ...]]
                ] = {}
                for obj in live_objs:
                    old_extents = obj.extents()
                    new_extents = tuple(extent_map.get(ext, ext) for ext in old_extents)
                    object_updates[obj.id] = (old_extents, new_extents)

                part_updates: dict[tuple[int, int], tuple[ObjectExtent, ObjectExtent]] = {}
                for upload, part in live_parts:
                    old_ext = part.to_extent()
                    if old_ext in extent_map:
                        part_updates[(upload.id, part.part_number)] = (
                            old_ext,
                            extent_map[old_ext],
                        )

                updated_objects += self._object_repo.update_extents_if_unchanged(
                    updates=object_updates
                )
                updated_multipart_parts += self._multipart_repo.update_part_extents_if_unchanged(
                    updates=part_updates
                )

                # Safety guard: verify no concurrent multipart completion promoted
                # an old-segment pointer into a live object before unlinking old_seg.
                post_live = self._collect_live_index()
                if post_live.objects_by_seg.get(seg.segment_id) or post_live.parts_by_seg.get(
                    seg.segment_id
                ):
                    compacted_segments += 1
                    rewritten_bytes += copied_bytes
                    new_segment_ids.append(new_seg_id)
                    continue

                reclaimed = self._segment_storage.delete_segment(seg.segment_id)
                deleted_old = True
                compacted_segments += 1
                deleted_segments += 1
                reclaimed_bytes += reclaimed
                rewritten_bytes += copied_bytes
                new_segment_ids.append(new_seg_id)
            finally:
                if not deleted_old:
                    self._segment_storage.release_segment(seg.segment_id)

        return CompactionResult(
            compacted_segments=compacted_segments,
            deleted_segments=deleted_segments,
            reclaimed_bytes=reclaimed_bytes,
            rewritten_bytes=rewritten_bytes,
            updated_objects=updated_objects,
            updated_multipart_parts=updated_multipart_parts,
            new_segment_ids=new_segment_ids,
        )
