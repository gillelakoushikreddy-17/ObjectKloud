"""Segment storage fragmentation inspection and compaction endpoints for API v1."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from objectkloud.api.dependencies import CompactionServiceDep, CurrentUserDep
from objectkloud.application.compaction import CompactionResult, SegmentUsageReport

router = APIRouter(prefix="/system/storage", tags=["Storage"])


class SegmentUsageResponse(BaseModel):
    """Per-segment live vs. dead byte report."""

    segment_id: int
    file_bytes: int
    live_bytes: int
    dead_bytes: int
    fragmentation_ratio: float
    is_busy: bool
    eligible_for_compaction: bool

    @classmethod
    def from_result(cls, report: SegmentUsageReport) -> SegmentUsageResponse:
        """Convert application SegmentUsageReport into an HTTP response schema."""
        return cls(
            segment_id=report.segment_id,
            file_bytes=report.file_bytes,
            live_bytes=report.live_bytes,
            dead_bytes=report.dead_bytes,
            fragmentation_ratio=report.fragmentation_ratio,
            is_busy=report.is_busy,
            eligible_for_compaction=report.eligible_for_compaction,
        )


class StorageStatsResponse(BaseModel):
    """Aggregated disk segment fragmentation metrics."""

    total_segments: int
    total_file_bytes: int
    total_live_bytes: int
    total_dead_bytes: int
    segments: list[SegmentUsageResponse]


class CompactionRequest(BaseModel):
    """Optional parameters controlling segment compaction behavior."""

    force: bool = False
    min_dead_ratio: float | None = Field(default=None, ge=0.0, le=1.0)


class CompactionResponse(BaseModel):
    """Summary returned after a segment compaction pass finishes."""

    compacted_segments: int
    deleted_segments: int
    reclaimed_bytes: int
    rewritten_bytes: int
    updated_objects: int
    updated_multipart_parts: int
    new_segment_ids: list[int]

    @classmethod
    def from_result(cls, result: CompactionResult) -> CompactionResponse:
        """Convert application CompactionResult into an HTTP response schema."""
        return cls(
            compacted_segments=result.compacted_segments,
            deleted_segments=result.deleted_segments,
            reclaimed_bytes=result.reclaimed_bytes,
            rewritten_bytes=result.rewritten_bytes,
            updated_objects=result.updated_objects,
            updated_multipart_parts=result.updated_multipart_parts,
            new_segment_ids=result.new_segment_ids,
        )


@router.get(
    "/stats",
    response_model=StorageStatsResponse,
    summary="Segment Storage Statistics",
    description="Inspect live vs. dead segment bytes and compaction eligibility.",
)
async def get_storage_stats(
    _current_user: CurrentUserDep,
    compaction_service: CompactionServiceDep,
) -> StorageStatsResponse:
    """Return per-segment and aggregated dead-space metrics."""
    stats = compaction_service.get_storage_stats()
    return StorageStatsResponse(
        total_segments=stats.total_segments,
        total_file_bytes=stats.total_file_bytes,
        total_live_bytes=stats.total_live_bytes,
        total_dead_bytes=stats.total_dead_bytes,
        segments=[SegmentUsageResponse.from_result(seg) for seg in stats.segments],
    )


@router.post(
    "/compact",
    response_model=CompactionResponse,
    summary="Compact Segment Storage",
    description="Copy live objects from fragmented segments and reclaim dead disk bytes.",
)
async def compact_storage(
    _current_user: CurrentUserDep,
    compaction_service: CompactionServiceDep,
    payload: CompactionRequest | None = None,
) -> CompactionResponse:
    """Run an online segment compaction pass and return reclaimed byte metrics."""
    resolved = payload or CompactionRequest()
    result = compaction_service.compact(
        force=resolved.force,
        min_dead_ratio=resolved.min_dead_ratio,
    )
    return CompactionResponse.from_result(result)
