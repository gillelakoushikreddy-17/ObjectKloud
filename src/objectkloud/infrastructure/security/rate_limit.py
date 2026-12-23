"""Thread-safe in-memory sliding-window rate limiter for single-node abuse protection."""

from __future__ import annotations

import math
import threading
import time
from collections import deque

from objectkloud.core.exceptions import RateLimitExceededError


class SlidingWindowRateLimiter:
    """Bounds request rates per (scope, client_key) using a sliding timestamp window.

    Note:
        This protects single-process deployments against automated signup floods and
        brute-force retries. Multi-worker or multi-node production deployments should
        pair this with a shared Redis store or edge WAF/CDN rate limiter.
    """

    def __init__(self, *, max_tracked_keys: int = 10_000) -> None:
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = {}
        self._max_tracked_keys = max_tracked_keys
        self._checks_since_prune = 0

    def check(
        self,
        *,
        scope: str,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> None:
        """Record a request attempt or raise RateLimitExceededError with retry_after."""
        now = time.monotonic()
        cutoff = now - window_seconds
        bucket_key = (scope, key)

        with self._lock:
            self._checks_since_prune += 1
            if self._checks_since_prune >= 256 or len(self._hits) > self._max_tracked_keys:
                self._prune_stale_locked(now=now)
                self._checks_since_prune = 0

            timestamps = self._hits.get(bucket_key)
            if timestamps is None:
                timestamps = deque()
                self._hits[bucket_key] = timestamps

            while timestamps and timestamps[0] <= cutoff:
                timestamps.popleft()

            if len(timestamps) >= max_requests:
                retry_after = max(1, math.ceil((timestamps[0] + window_seconds) - now))
                raise RateLimitExceededError(
                    "Too many requests. Please wait before trying again.",
                    details={
                        "scope": scope,
                        "retry_after_seconds": retry_after,
                    },
                )

            timestamps.append(now)

    def _prune_stale_locked(self, *, now: float) -> None:
        stale_keys = [
            bucket_key
            for bucket_key, timestamps in self._hits.items()
            if not timestamps or timestamps[-1] < (now - 7200)
        ]
        for bucket_key in stale_keys:
            del self._hits[bucket_key]
