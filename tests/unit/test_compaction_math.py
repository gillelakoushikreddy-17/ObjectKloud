"""Unit tests for segment compaction interval accounting."""

from __future__ import annotations

from objectkloud.application.compaction import _merge_interval_bytes


def test_merge_interval_bytes_handles_gaps_overlaps_and_bounds() -> None:
    """Verify interval merging sums unique live byte coverage accurately."""
    assert _merge_interval_bytes([], max_size=100) == 0
    assert _merge_interval_bytes([(0, 10), (20, 5)], max_size=100) == 15
    assert _merge_interval_bytes([(0, 15), (10, 15), (50, 10)], max_size=100) == 35
    assert _merge_interval_bytes([(90, 25), (120, 10), (0, 0)], max_size=100) == 10
