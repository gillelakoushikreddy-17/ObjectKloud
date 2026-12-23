"""Reproducible end-to-end performance benchmarks for ObjectKloud.

Usage:
    python benchmarks/benchmark_storage.py
    python benchmarks/benchmark_storage.py --json
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import tempfile
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from objectkloud.core.config import AppEnvironment, LogFormat, LogLevel, Settings
from objectkloud.main import create_app
from objectkloud_sdk import ObjectKloudClient, decrypt_bytes, encrypt_bytes, generate_key


def _p95_ms(samples_ms: list[float]) -> float:
    ordered = sorted(samples_ms)
    idx = min(len(ordered) - 1, max(0, round(0.95 * (len(ordered) - 1))))
    return ordered[idx]


def run_benchmarks(
    *,
    object_size_kb: int = 256,
    iterations: int = 12,
    multipart_size_mb: int = 4,
    multipart_part_mb: int = 1,
) -> dict[str, Any]:
    """Execute storage, range-read, multipart, compaction, and AES-GCM benchmarks."""
    object_bytes = object_size_kb * 1024
    payload = os.urandom(object_bytes)
    multipart_payload = os.urandom(multipart_size_mb * 1024 * 1024)
    part_bytes = multipart_part_mb * 1024 * 1024
    key = generate_key()

    with tempfile.TemporaryDirectory(prefix="objectkloud-bench-") as tmp:
        root = Path(tmp)
        settings = Settings(
            _env_file=None,
            app_env=AppEnvironment.TESTING,
            log_level=LogLevel.ERROR,
            log_format=LogFormat.CONSOLE,
            secret_key="benchmark-signing-secret-key-with-plenty-of-length-99",
            embeddeddb_path=root / "db",
            storage_path=root / "segments",
            default_storage_quota_mb=512,
            max_upload_size_mb=64,
            segment_max_size_mb=64,
            admin_usernames="bench",
            require_email_verification=False,
        )
        app = create_app(settings)

        results: dict[str, Any] = {
            "object_size_kb": object_size_kb,
            "iterations": iterations,
            "multipart_size_mb": multipart_size_mb,
            "metrics": [],
        }

        with TestClient(app) as http_client:
            sdk = ObjectKloudClient(client=http_client)
            sdk.register("bench", "bench-password-123")
            sdk.login("bench", "bench-password-123")
            sdk.create_bucket("bench-bucket")

            # 1. Single PUT uploads.
            put_ms: list[float] = []
            for i in range(iterations):
                t0 = time.perf_counter()
                sdk.upload_bytes("bench-bucket", f"obj-{i}.bin", payload)
                put_ms.append((time.perf_counter() - t0) * 1000.0)
            put_mb_s = ((object_bytes * iterations) / (1024 * 1024)) / (sum(put_ms) / 1000.0)
            results["metrics"].append(
                {
                    "operation": f"Single PUT ({object_size_kb} KB)",
                    "throughput_mb_s": round(put_mb_s, 2),
                    "avg_ms": round(statistics.mean(put_ms), 2),
                    "p95_ms": round(_p95_ms(put_ms), 2),
                }
            )

            # 2. Full GET downloads.
            get_ms: list[float] = []
            for i in range(iterations):
                t0 = time.perf_counter()
                data = sdk.download_bytes("bench-bucket", f"obj-{i}.bin")
                get_ms.append((time.perf_counter() - t0) * 1000.0)
                assert len(data) == object_bytes
            get_mb_s = ((object_bytes * iterations) / (1024 * 1024)) / (sum(get_ms) / 1000.0)
            results["metrics"].append(
                {
                    "operation": f"Full GET ({object_size_kb} KB)",
                    "throughput_mb_s": round(get_mb_s, 2),
                    "avg_ms": round(statistics.mean(get_ms), 2),
                    "p95_ms": round(_p95_ms(get_ms), 2),
                }
            )

            # 3. HTTP 206 Range read (64 KB slice from middle).
            range_ms: list[float] = []
            auth_headers = {
                "Authorization": f"Bearer {sdk.access_token}",
                "Range": "bytes=65536-131071",
            }
            for i in range(iterations):
                t0 = time.perf_counter()
                resp = http_client.get(
                    f"/api/v1/buckets/bench-bucket/objects/obj-{i}.bin",
                    headers=auth_headers,
                )
                range_ms.append((time.perf_counter() - t0) * 1000.0)
                assert resp.status_code == 206
                assert len(resp.content) == 65536
            results["metrics"].append(
                {
                    "operation": "HTTP 206 Range (64 KB)",
                    "throughput_mb_s": round(
                        ((65536 * iterations) / (1024 * 1024)) / (sum(range_ms) / 1000.0),
                        2,
                    ),
                    "avg_ms": round(statistics.mean(range_ms), 2),
                    "p95_ms": round(_p95_ms(range_ms), 2),
                }
            )

            # 4. Multipart upload (zero-copy completion).
            t0 = time.perf_counter()
            mp_meta = sdk.upload_bytes(
                "bench-bucket",
                "big.bin",
                multipart_payload,
                multipart_threshold_bytes=1024,
                part_size_bytes=part_bytes,
            )
            mp_ms = (time.perf_counter() - t0) * 1000.0
            assert mp_meta["part_count"] == multipart_size_mb // multipart_part_mb
            results["metrics"].append(
                {
                    "operation": (
                        f"Multipart Upload ({multipart_size_mb} MB / {multipart_part_mb} MB parts)"
                    ),
                    "throughput_mb_s": round(multipart_size_mb / (mp_ms / 1000.0), 2),
                    "avg_ms": round(mp_ms, 2),
                    "p95_ms": round(mp_ms, 2),
                }
            )

            # 5. Client-side AES-256-GCM-CHUNKED-V1 encrypt / decrypt.
            t0 = time.perf_counter()
            ciphertext, enc_meta = encrypt_bytes(multipart_payload, key_bytes=key)
            enc_ms = (time.perf_counter() - t0) * 1000.0

            t0 = time.perf_counter()
            recovered = decrypt_bytes(ciphertext, enc_meta, key_bytes=key)
            dec_ms = (time.perf_counter() - t0) * 1000.0
            assert len(recovered) == len(multipart_payload)

            results["metrics"].append(
                {
                    "operation": f"AES-256-GCM Encrypt ({multipart_size_mb} MB)",
                    "throughput_mb_s": round(multipart_size_mb / (enc_ms / 1000.0), 2),
                    "avg_ms": round(enc_ms, 2),
                    "p95_ms": round(enc_ms, 2),
                }
            )
            results["metrics"].append(
                {
                    "operation": f"AES-256-GCM Decrypt ({multipart_size_mb} MB)",
                    "throughput_mb_s": round(multipart_size_mb / (dec_ms / 1000.0), 2),
                    "avg_ms": round(dec_ms, 2),
                    "p95_ms": round(dec_ms, 2),
                }
            )

            # 6. Segment compaction after deleting 75% of single objects.
            for i in range(0, iterations - (iterations // 4)):
                sdk.delete_object("bench-bucket", f"obj-{i}.bin")
            t0 = time.perf_counter()
            compact_res = sdk.compact_storage(force=True)
            cmp_ms = (time.perf_counter() - t0) * 1000.0
            results["compaction"] = {
                "duration_ms": round(cmp_ms, 2),
                "compacted_segments": compact_res["compacted_segments"],
                "reclaimed_bytes": compact_res["reclaimed_bytes"],
                "rewritten_bytes": compact_res["rewritten_bytes"],
            }

    return results


def _print_markdown(results: dict[str, Any]) -> None:
    print(
        f"# ObjectKloud Benchmark "
        f"(object={results['object_size_kb']} KB x {results['iterations']}, "
        f"multipart={results['multipart_size_mb']} MB)\n"
    )
    print("| Operation | Throughput (MB/s) | Avg (ms) | P95 (ms) |")
    print("|---|---:|---:|---:|")
    for row in results["metrics"]:
        print(
            f"| {row['operation']} | {row['throughput_mb_s']:.2f} "
            f"| {row['avg_ms']:.2f} | {row['p95_ms']:.2f} |"
        )
    cmp_data = results["compaction"]
    reclaimed_mb = cmp_data["reclaimed_bytes"] / (1024 * 1024)
    rewritten_mb = cmp_data["rewritten_bytes"] / (1024 * 1024)
    print(
        f"\nCompaction: {cmp_data['duration_ms']:.2f} ms | "
        f"compacted={cmp_data['compacted_segments']} segment(s) | "
        f"reclaimed={reclaimed_mb:.2f} MB | rewritten={rewritten_mb:.2f} MB"
    )


def main() -> int:
    """CLI entrypoint for running ObjectKloud storage & crypto benchmarks."""
    parser = argparse.ArgumentParser(description="Benchmark ObjectKloud storage and crypto.")
    parser.add_argument("--object-size-kb", type=int, default=256)
    parser.add_argument("--iterations", type=int, default=12)
    parser.add_argument("--multipart-size-mb", type=int, default=4)
    parser.add_argument("--multipart-part-mb", type=int, default=1)
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args()

    results = run_benchmarks(
        object_size_kb=args.object_size_kb,
        iterations=args.iterations,
        multipart_size_mb=args.multipart_size_mb,
        multipart_part_mb=args.multipart_part_mb,
    )
    if args.as_json:
        print(json.dumps(results, indent=2))
    else:
        _print_markdown(results)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
