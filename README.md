# ObjectKloud

ObjectKloud is an S3-inspired, zero-knowledge object storage platform built with Python and FastAPI. It is engineered for long-term evolution into a secure, high-throughput storage system where client-side cryptography keeps plaintext data and file encryption keys off the server.

> **Current Stage:** Milestone 06 — Multipart Uploads & Online Segment Compaction (resumable S3-style multipart uploads, zero-copy multi-extent `206` Range downloads, and crash-safe dead-space compaction).

---

## Architecture Overview

ObjectKloud uses a **Modular Monolith** architecture with strict inward dependency direction across five core layers:

1. **API / Presentation Layer (`src/objectkloud/api/`)**: FastAPI routers, versioned `/api/v1` endpoints, probe endpoints (`/health/live`, `/health/ready`), Pydantic request/response schemas, dependency injection providers, and exception-to-HTTP translation.
2. **Application / Service Layer (`src/objectkloud/application/`)**: Framework-agnostic use cases (`HealthService`, `ReadinessState`) and explicit `Protocol` ports (`DatabaseHealthProbe`, `SequenceAllocator`, `IdentifierIndex`).
3. **Domain Layer (`src/objectkloud/domain/`)**: Pure business entities, value objects, and domain invariants (expanded in upcoming milestones without framework coupling).
4. **Infrastructure / Persistence Layer (`src/objectkloud/infrastructure/`)**: Concrete `EmbeddedDB` adapters (`EmbeddedDBManager`, `EmbeddedDBSequenceAllocator`, `EmbeddedDBIdentifierIndex`, and JSON/64-bit key codec).
5. **Core Configuration & Shared Components (`src/objectkloud/core/`)**: Environment-based `Settings`, centralized `logging`, and framework-agnostic `ObjectKloudError` hierarchy.
6. **Bounded-Context Modules (`src/objectkloud/modules/`)**: Cohesive vertical feature slices added as domain capabilities are introduced.

See [docs/architecture/overview.md](docs/architecture/overview.md), [docs/decisions/0001-modular-monolith.md](docs/decisions/0001-modular-monolith.md), and [docs/decisions/0002-embeddeddb-id-mapping.md](docs/decisions/0002-embeddeddb-id-mapping.md) for detailed design rationale.

---

## Directory Structure

```text
ObjectKloud/
├── src/
│   └── objectkloud/
│       ├── __init__.py
│       ├── main.py
│       ├── api/
│       │   ├── __init__.py
│       │   ├── dependencies.py
│       │   ├── exception_handlers.py
│       │   ├── router.py
│       │   ├── endpoints/
│       │   │   ├── __init__.py
│       │   │   └── health.py
│       │   └── v1/
│       │       ├── __init__.py
│       │       ├── router.py
│       │       └── endpoints/
│       │           ├── __init__.py
│       │           └── system.py
│       ├── core/
│       │   ├── __init__.py
│       │   ├── config.py
│       │   ├── logging.py
│       │   └── exceptions.py
│       ├── domain/
│       │   └── __init__.py
│       ├── application/
│       │   ├── __init__.py
│       │   ├── health.py
│       │   └── storage.py
│       ├── infrastructure/
│       │   ├── __init__.py
│       │   └── embeddeddb/
│       │       ├── __init__.py
│       │       ├── codec.py
│       │       ├── index.py
│       │       ├── manager.py
│       │       └── sequences.py
│       └── modules/
│           └── __init__.py
├── tests/
│   ├── __init__.py
│   ├── conftest.py
│   ├── unit/
│   │   ├── __init__.py
│   │   ├── test_codec.py
│   │   ├── test_config.py
│   │   ├── test_health_service.py
│   │   └── test_logging.py
│   └── integration/
│       ├── __init__.py
│       ├── test_app_init.py
│       ├── test_embeddeddb_manager.py
│       ├── test_exception_handling.py
│       ├── test_health_endpoints.py
│       ├── test_routing.py
│       └── test_sequences_and_index.py
├── docs/
│   ├── architecture/
│   │   └── overview.md
│   └── decisions/
│       ├── 0001-modular-monolith.md
│       └── 0002-embeddeddb-id-mapping.md
├── .env.example
├── .gitignore
├── pyproject.toml
└── README.md
```

---

## Installation

1. Create and activate a Python 3.11+ virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

2. Install the local custom `embeddeddb` engine in editable mode:

```bash
pip install -e /Users/g.saikrishnareddy/Projects/embeddeddb
```

3. Install ObjectKloud in editable mode with development dependencies:

```bash
pip install -e ".[dev]"
```

4. Optional environment file setup:

```bash
cp .env.example .env
```

---

## Running the Application

Start the ASGI server using Uvicorn:

```bash
uvicorn objectkloud.main:app --reload --port 8000
```

Or using the explicit application factory:

```bash
uvicorn objectkloud.main:create_app --factory --reload --port 8000
```

### Available Endpoints

| Method & Path | Purpose |
|---|---|
| `GET /health/live` | Constant-time, zero-I/O liveness probe confirming the application process is responsive |
| `GET /health/ready` | Readiness probe verifying application initialization and `EmbeddedDB` health (`is_open` and not `is_poisoned`) |
| `GET /api/v1/system/info` | Non-sensitive service metadata under the versioned v1 API |
| `POST /api/v1/auth/register` | Register a new user account with the configured default storage quota |
| `POST /api/v1/auth/login` | Verify credentials and issue a signed HS256 JWT bearer token |
| `GET /api/v1/auth/me` | Return the authenticated caller's profile and storage quota usage |
| `POST /api/v1/buckets` | Create a globally unique storage bucket owned by the authenticated user |
| `GET /api/v1/buckets` | List all storage buckets owned by the authenticated user |
| `GET /api/v1/buckets/{name}` | Retrieve metadata for a bucket if owned by caller or `public_read` |
| `DELETE /api/v1/buckets/{name}` | Delete an empty bucket owned by the authenticated user |
| `PUT /api/v1/buckets/{name}/objects/{key}` | Stream an object payload into disk segments and commit metadata atomically |
| `GET /api/v1/buckets/{name}/objects` | List objects in a bucket with optional `prefix` and pagination |
| `HEAD /api/v1/buckets/{name}/objects/{key}` | Fetch object metadata headers (`Content-Length`, `ETag`, `Accept-Ranges`) |
| `GET /api/v1/buckets/{name}/objects/{key}` | Stream full (`200`) or partial `Range` (`206`) object downloads |
| `DELETE /api/v1/buckets/{name}/objects/{key}` | Delete an object and release bucket stats & user storage quota |
| `POST /api/v1/buckets/{name}/uploads` | Initiate a resumable multipart upload session |
| `GET /api/v1/buckets/{name}/uploads` | List active multipart upload sessions inside an owned bucket |
| `GET /api/v1/buckets/{name}/uploads/{upload_id}` | Retrieve uploaded parts and metadata for a multipart upload |
| `PUT /api/v1/buckets/{name}/uploads/{upload_id}/parts/{part_number}` | Stream a numbered part payload into disk segment storage |
| `POST /api/v1/buckets/{name}/uploads/{upload_id}/complete` | Validate part ETags and atomically commit the assembled object |
| `DELETE /api/v1/buckets/{name}/uploads/{upload_id}` | Abort an active multipart upload session |
| `GET /api/v1/system/storage/stats` | Inspect live vs. dead segment bytes and compaction eligibility |
| `POST /api/v1/system/storage/compact` | Compact fragmented disk segments and reclaim dead bytes |
| `GET /docs` | Interactive Swagger / OpenAPI documentation |

---

## Running Tests & Quality Checks

Run the full test suite:

```bash
pytest -v
```

Run Ruff linting and formatting checks:

```bash
ruff check src tests
ruff format --check src tests
```

Run strict static type checking:

```bash
mypy src tests
```
