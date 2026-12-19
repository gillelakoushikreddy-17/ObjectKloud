# ObjectCloud — Architecture Overview (Milestone 03)

## 1. Why a Modular Monolith?

ObjectCloud is designed as a **Modular Monolith** rather than an early set of microservices or an unstructured CRUD script collection:

- **Clear module boundaries without network tax:** Zero-knowledge object storage demands tight transactional coordination between metadata indexing, quota enforcement, and ciphertext segment writes. Running inside a single process avoids distributed consensus overhead and partial-failure complexity.
- **Explicit internal contracts:** Separating API, Application, Domain, and Infrastructure behind explicit interfaces (`Protocol` ports) makes individual modules straightforward to replace, test in isolation, or extract into standalone services later.
- **Low operational footprint:** A single ASGI deployable keeps local development, testing, and deployment deterministic while enforcing strict architectural boundaries.

---

## 2. Layer Responsibilities

| Layer | Package | Responsibilities | Allowed Dependencies |
|---|---|---|---|
| **API / Presentation** | `objectcloud.api` | FastAPI routers, URL versioning (`/api/v1`), probe endpoints (`/health/live`, `/health/ready`), Pydantic request/response schemas, DI wiring (`dependencies.py`), and HTTP exception mapping (`exception_handlers.py`). | `application`, `core`, `domain` (plus composition in `dependencies.py`) |
| **Application / Service** | `objectcloud.application` | Use-case orchestration (`HealthService`, `ReadinessState`), and explicit `Protocol` ports (`DatabaseHealthProbe`, `SequenceAllocator`, `IdentifierIndex`). | `domain`, `core` |
| **Domain** | `objectcloud.domain` | Pure business entities, value objects, domain invariants, and domain rules with zero web or storage framework imports. | Python stdlib |
| **Infrastructure** | `objectcloud.infrastructure` | Concrete `EmbeddedDB` lifecycle manager (`EmbeddedDBManager`), JSON/64-bit key codec, `EmbeddedDBSequenceAllocator`, and `EmbeddedDBIdentifierIndex`. | `application`, `domain`, `core`, `embeddeddb` |
| **Core** | `objectcloud.core` | Environment configuration (`Settings`), centralized logging (`configure_logging`), and framework-agnostic exception hierarchy (`ObjectCloudError`). | Python stdlib, `pydantic-settings` |
| **Modules** | `objectcloud.modules` | Bounded-context vertical slices (future `identity`, `buckets`, `objects`) organizing module-specific API, application, and domain slices cleanly. | Explicit public module interfaces |

---

## 3. Dependency Direction

All dependencies point **inward** toward the Domain and Application layers. The API and Infrastructure layers both depend on Application interfaces/services, while Domain and Application never import FastAPI, HTTPX, or `embeddeddb` directly.

```mermaid
flowchart TB
    API["API / Presentation Layer<br/>(objectcloud.api)"]
    APP["Application / Service Layer<br/>(objectcloud.application)"]
    DOM["Domain Layer<br/>(objectcloud.domain)"]
    INFRA["Infrastructure Layer<br/>(objectcloud.infrastructure.embeddeddb)"]
    CORE["Core Shared Foundations<br/>(objectcloud.core)"]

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

ObjectCloud uses your custom local **`embeddeddb`** engine rather than a predefined third-party database (such as PostgreSQL or SQLite).

### Startup & Shutdown (`main.py` `lifespan`)
1. `create_app()` loads `Settings`, configures logging, constructs `ReadinessState(initialized=False)`, and instantiates `EmbeddedDBManager(settings.embeddeddb_path)` without opening the database at import time.
2. When ASGI `lifespan` starts, ObjectCloud ensures `settings.storage_path` exists, calls `db_manager.open()` (which runs WAL recovery and acquires `embeddeddb.lock`), and marks `ReadinessState.mark_initialized()`.
3. On shutdown (`finally`), ObjectCloud marks `ReadinessState.mark_shutting_down()` and calls `db_manager.close()` to flush pages and release the OS lock.

### Probes & Request Flow
- **`GET /health/live`:** Zero-I/O check returning HTTP `200` as long as the Python/FastAPI process is responsive.
- **`GET /health/ready`:** Evaluates both `ReadinessState.is_ready` and `EmbeddedDBManager.is_healthy()` (`is_open and not is_poisoned`). Returns `200` when ready or `503` when initializing, shutting down, closed, or poisoned.

---

## 5. 64-Bit Key Mapping & Future Milestones

Because `EmbeddedDB` strictly requires signed 64-bit integer keys (`[-2^63, 2^63 - 1]`) and `bytes` values:
- `EmbeddedDBSequenceAllocator` stores monotonic counters per sequence name in the `_sequences` tree inside atomic transactions.
- `EmbeddedDBIdentifierIndex` maps `(namespace, key)` strings to unique `int64` IDs in `_string_to_id` using collision-safe JSON buckets keyed by 64-bit BLAKE2b digests (`read_bucket`/`write_bucket`), preventing hash-truncation collisions.
- Upcoming milestones (`buckets`, `objects`, and ciphertext segment streaming) will build repositories and services directly on top of these ports and adapters, along with Milestone 03's `users` tree (`EmbeddedDBUserRepository`, `ScryptPasswordHasher`, `JWTTokenService`, and atomic quota enforcement).
