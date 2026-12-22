# ObjectKloud — Architecture Overview (Milestone 08 — Complete)

## 1. Why a Modular Monolith?

ObjectKloud is designed as a **Modular Monolith** rather than an early set of microservices or an unstructured CRUD script collection:

- **Clear module boundaries without network tax:** Zero-knowledge object storage demands tight transactional coordination between metadata indexing, quota enforcement, and ciphertext segment writes. Running inside a single process avoids distributed consensus overhead and partial-failure complexity.
- **Explicit internal contracts:** Separating API, Application, Domain, and Infrastructure behind explicit interfaces (`Protocol` ports) makes individual modules straightforward to replace, test in isolation, or extract into standalone services later.
- **Low operational footprint:** A single ASGI deployable keeps local development, testing, and deployment deterministic while enforcing strict architectural boundaries.

---

## 2. Layer Responsibilities

| Layer | Package | Responsibilities | Allowed Dependencies |
|---|---|---|---|
| **API / Presentation** | `objectkloud.api` | FastAPI routers, URL versioning (`/api/v1`), probe endpoints (`/health/live`, `/health/ready`), Pydantic request/response schemas, DI wiring (`dependencies.py`), and HTTP exception mapping (`exception_handlers.py`). | `application`, `core`, `domain` (plus composition in `dependencies.py`) |
| **Application / Service** | `objectkloud.application` | Use-case orchestration (`AuthService`, `BucketService`, `ObjectService`, `MultipartService`, `CompactionService`, `HealthService`) and explicit `Protocol` ports (`UserRepository`, `BucketRepository`, `ObjectRepository`, `MultipartRepository`, `SegmentStorage`, `DatabaseHealthProbe`, `SequenceAllocator`, `IdentifierIndex`). | `domain`, `core` |
| **Domain** | `objectkloud.domain` | Pure business entities, value objects, and domain invariants (`User`, `Bucket`, `ObjectMetadata`, `ObjectExtent`, `MultipartUpload`, `MultipartPart`) with zero web or storage framework imports. | Python stdlib |
| **Infrastructure** | `objectkloud.infrastructure` | Concrete `EmbeddedDB` lifecycle & repositories (`EmbeddedDBManager`, user/bucket/object/multipart repositories, `_sequences`, `_string_to_id`), security (`ScryptPasswordHasher`, `JWTTokenService`), and `LocalSegmentStorage`. | `application`, `domain`, `core`, `embeddeddb` |
| **Core** | `objectkloud.core` | Environment configuration (`Settings`), centralized logging (`configure_logging`), and framework-agnostic exception hierarchy (`ObjectKloudError`). | Python stdlib, `pydantic-settings` |
| **Modules** | `objectkloud.modules` | Bounded-context vertical slices (future `identity`, `buckets`, `objects`) organizing module-specific API, application, and domain slices cleanly. | Explicit public module interfaces |

---

## 3. Dependency Direction

All dependencies point **inward** toward the Domain and Application layers. The API and Infrastructure layers both depend on Application interfaces/services, while Domain and Application never import FastAPI, HTTPX, or `embeddeddb` directly.

```mermaid
flowchart TB
    API["API / Presentation Layer<br/>(objectkloud.api)"]
    APP["Application / Service Layer<br/>(objectkloud.application)"]
    DOM["Domain Layer<br/>(objectkloud.domain)"]
    INFRA["Infrastructure Layer<br/>(objectkloud.infrastructure.embeddeddb)"]
    CORE["Core Shared Foundations<br/>(objectkloud.core)"]

    API --> APP
    API --> DOM
    API --> CORE
    APP --> DOM
    APP --> CORE
    INFRA -.->|"implements Protocols defined in"| APP
    INFRA --> DOM
    INFRA --> CORE
```

---

## 4. `EmbeddedDB` Lifecycle & Request Flow

ObjectKloud uses your custom local **`embeddeddb`** engine rather than a predefined third-party database (such as PostgreSQL or SQLite).

### Startup & Shutdown (`main.py` `lifespan`)
1. `create_app()` loads `Settings`, configures logging, constructs `ReadinessState(initialized=False)`, and instantiates `EmbeddedDBManager(settings.embeddeddb_path)` without opening the database at import time.
2. When ASGI `lifespan` starts, ObjectKloud ensures `settings.storage_path` exists, calls `db_manager.open()` (which runs WAL recovery and acquires `embeddeddb.lock`), and marks `ReadinessState.mark_initialized()`.
3. On shutdown (`finally`), ObjectKloud marks `ReadinessState.mark_shutting_down()` and calls `db_manager.close()` to flush pages and release the OS lock.

### Probes & Request Flow
- **`GET /health/live`:** Zero-I/O check returning HTTP `200` as long as the Python/FastAPI process is responsive.
- **`GET /health/ready`:** Evaluates both `ReadinessState.is_ready` and `EmbeddedDBManager.is_healthy()` (`is_open and not is_poisoned`). Returns `200` when ready or `503` when initializing, shutting down, closed, or poisoned.

---

## 5. 64-Bit Key Mapping & Future Milestones

Because `EmbeddedDB` strictly requires signed 64-bit integer keys (`[-2^63, 2^63 - 1]`) and `bytes` values:
- `EmbeddedDBSequenceAllocator` stores monotonic counters per sequence name in the `_sequences` tree inside atomic transactions.
- `EmbeddedDBIdentifierIndex` maps `(namespace, key)` strings to unique `int64` IDs in `_string_to_id` using collision-safe JSON buckets keyed by 64-bit BLAKE2b digests (`read_bucket`/`write_bucket`), preventing hash-truncation collisions.
- **Milestones 03–06 Storage & Control/Data Plane Split:**
  - `users` tree + salted `scrypt` / `HS256` JWT authentication and atomic storage quota enforcement.
  - `buckets` tree + `_owner_buckets` secondary index enforcing DNS-safe names and non-empty delete protection.
  - `objects` tree + `_bucket_objects` secondary index pointing into `LocalSegmentStorage` (`segment-XXXXXX.dat`) managed via an in-memory $O(1)$ writable min-heap pool (`_writable_heap` + `_writable_set`) loaded once on first write.
  - `multipart_uploads` tree + `_bucket_uploads` secondary index supporting resumable S3-style multipart uploads, zero-copy multi-extent assembly (`ObjectExtent`), composite ETags (`<sha256>-<part_count>`), cross-part `206` Range downloads, and crash-safe online segment compaction (`CompactionService`).
  - **Milestone 07 Zero-Knowledge Encryption & Python SDK (`src/objectkloud_sdk/`):** Standalone client library providing `PBKDF2-SHA256` key derivation and chunked authenticated `AES-256-GCM` encryption (`AES-256-GCM-CHUNKED-V1` with per-chunk index + EOF AAD), automatic single-PUT vs multipart uploads, and strict server validation (`validate_encryption_metadata`) rejecting any key/secret material via `X-ObjectKloud-Encryption`.
  - **Milestone 08 Web Drive UI, CLI & Benchmarks:** Browser single-page Drive (`src/objectkloud/web/`) served at `/` and `/drive` implementing the exact same `AES-256-GCM-CHUNKED-V1` format via Web Crypto API (`crypto.subtle`), a zero-dependency `objectkloud` CLI (`src/objectkloud_sdk/cli.py`), and a reproducible end-to-end benchmark runner (`benchmarks/benchmark_storage.py`).
