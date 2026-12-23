# ObjectKloud

ObjectKloud is an S3-inspired, zero-knowledge object storage platform built with Python and FastAPI. It is engineered for long-term evolution into a secure, high-throughput storage system where client-side cryptography keeps plaintext data and file encryption keys off the server.

> **Current Stage:** Milestone 08 (Complete — 8/8) — Zero-Knowledge Web Drive UI (Web Crypto API), Python SDK CLI, and Performance Benchmarks.

---

## Architecture Overview

ObjectKloud uses a **Modular Monolith** architecture with strict inward dependency direction across its core layers:

1. **API / Presentation Layer (`src/objectkloud/api/`)**: FastAPI routers, versioned `/api/v1` endpoints (`auth`, `buckets`, `objects`, `multipart`, `storage`, `system`), probe endpoints (`/health/live`, `/health/ready`), Pydantic request/response schemas, dependency injection providers, and exception-to-HTTP translation.
2. **Application / Service Layer (`src/objectkloud/application/`)**: Framework-agnostic use cases (`AuthService`, `BucketService`, `ObjectService`, `MultipartService`, `CompactionService`, `HealthService`) and explicit `Protocol` ports (`UserRepository`, `BucketRepository`, `ObjectRepository`, `MultipartRepository`, `SegmentStorage`, `DatabaseHealthProbe`, `SequenceAllocator`, `IdentifierIndex`).
3. **Domain Layer (`src/objectkloud/domain/`)**: Pure business entities, value objects, and domain invariants (`User`, `Bucket`, `ObjectMetadata`, `ObjectExtent`, `MultipartUpload`, `MultipartPart`, `parse_byte_range`, `compute_multipart_etag`) with zero framework coupling.
4. **Infrastructure / Persistence Layer (`src/objectkloud/infrastructure/`)**: Concrete `EmbeddedDB` repositories and lifecycle manager (`EmbeddedDBManager`, users/buckets/objects/multipart repositories, `_sequences`, `_string_to_id`), security adapters (`ScryptPasswordHasher`, `JWTTokenService`), and `LocalSegmentStorage` (append-only rotating segments with an $O(1)$ writable min-heap pool).
5. **Core Configuration & Shared Components (`src/objectkloud/core/`)**: Environment-based `Settings`, centralized `logging`, and framework-agnostic `ObjectKloudError` hierarchy.
6. **Bounded-Context Modules (`src/objectkloud/modules/`)**: Reserved namespace for cohesive vertical feature slices.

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
│       │   │   ├── health.py
│       │   │   └── web.py
│       │   └── v1/
│       │       ├── __init__.py
│       │       ├── router.py
│       │       └── endpoints/
│       │           ├── __init__.py
│       │           ├── auth.py
│       │           ├── buckets.py
│       │           ├── multipart.py
│       │           ├── objects.py
│       │           ├── storage.py
│       │           └── system.py
│       ├── core/
│       │   ├── __init__.py
│       │   ├── config.py
│       │   ├── exceptions.py
│       │   └── logging.py
│       ├── domain/
│       │   ├── __init__.py
│       │   ├── buckets.py
│       │   ├── multipart.py
│       │   ├── objects.py
│       │   └── users.py
│       ├── application/
│       │   ├── __init__.py
│       │   ├── auth.py
│       │   ├── buckets.py
│       │   ├── compaction.py
│       │   ├── health.py
│       │   ├── multipart.py
│       │   ├── objects.py
│       │   └── storage.py
│       ├── infrastructure/
│       │   ├── __init__.py
│       │   ├── embeddeddb/
│       │   │   ├── __init__.py
│       │   │   ├── bucket_repository.py
│       │   │   ├── codec.py
│       │   │   ├── index.py
│       │   │   ├── manager.py
│       │   │   ├── multipart_repository.py
│       │   │   ├── object_repository.py
│       │   │   ├── sequences.py
│       │   │   └── user_repository.py
│       │   ├── security/
│       │   │   ├── __init__.py
│       │   │   ├── passwords.py
│       │   │   └── tokens.py
│       │   └── storage/
│       │       ├── __init__.py
│       │       └── segments.py
│       └── modules/
│           └── __init__.py
│       └── web/
│           ├── app.js
│           ├── crypto.js
│           ├── index.html
│           └── styles.css
├── src/objectkloud_sdk/
│   ├── __init__.py
│   ├── cli.py
│   ├── client.py
│   ├── crypto.py
│   └── exceptions.py
├── benchmarks/
│   └── benchmark_storage.py
├── tests/
│   ├── __init__.py
│   ├── conftest.py
│   ├── unit/
│   │   ├── __init__.py
│   │   ├── test_bucket_domain.py
│   │   ├── test_codec.py
│   │   ├── test_compaction_math.py
│   │   ├── test_config.py
│   │   ├── test_health_service.py
│   │   ├── test_logging.py
│   │   ├── test_multipart_domain.py
│   │   ├── test_object_domain.py
│   │   ├── test_sdk_cli.py
│   │   ├── test_sdk_crypto.py
│   │   ├── test_security.py
│   │   └── test_user_domain.py
│   └── integration/
│       ├── __init__.py
│       ├── test_app_init.py
│       ├── test_auth_endpoints.py
│       ├── test_bucket_endpoints.py
│       ├── test_bucket_repository.py
│       ├── test_embeddeddb_manager.py
│       ├── test_exception_handling.py
│       ├── test_health_endpoints.py
│       ├── test_multipart_and_compaction.py
│       ├── test_object_endpoints.py
│       ├── test_routing.py
│       ├── test_sdk_e2e.py
│       ├── test_segment_storage.py
│       ├── test_sequences_and_index.py
│       ├── test_user_repository.py
│       └── test_web_ui.py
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

1. Clone the repository **with the `embeddedDB` submodule**:

```bash
git clone --recurse-submodules https://github.com/gillelakoushikreddy-17/ObjectKloud.git
cd ObjectKloud
```

*(If you already cloned without `--recurse-submodules`, run `git submodule update --init --recursive`.)*

2. Create and activate a Python 3.11+ virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate  # Windows PowerShell: .venv\Scripts\Activate.ps1
```

3. Install the bundled `embeddedDB` engine from the submodule:

```bash
pip install -e ./backend/embeddedDB
```

4. Install ObjectKloud in editable mode with development dependencies:

```bash
pip install -e ".[dev]"
```

5. Optional environment file setup (note: `data/` is gitignored, so every fresh clone starts with an empty database — register an account and create a bucket after starting the server):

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
| `GET /` / `GET /drive` | Zero-knowledge Web Drive & Photos UI (mandatory once-per-session RAM Vault passphrase, decrypted thumbnails, full-screen lightbox, browser-side `AES-256-GCM-CHUNKED-V1` via Web Crypto API) |
| `GET /health/live` | Constant-time, zero-I/O liveness probe confirming the application process is responsive |
| `GET /health/ready` | Readiness probe verifying application initialization and `EmbeddedDB` health (`is_open` and not `is_poisoned`) |
| `GET /api/v1/system/info` | Non-sensitive service metadata under the versioned v1 API |
| `POST /api/v1/auth/register` | Register a new account (unique username + email, IP rate limited, sends 6-digit OTP when enabled) |
| `POST /api/v1/auth/verify-email` | Confirm account email ownership via 6-digit OTP (expiry + 5-attempt lockout) |
| `POST /api/v1/auth/resend-verification` | Resend a fresh 6-digit OTP code (60s cooldown, non-enumerating response) |
| `POST /api/v1/auth/login` | Verify username/email + password (rate limited, requires verified email when enabled) and issue HS256 JWT |
| `GET /api/v1/auth/me` | Return the authenticated caller's profile, verification state, and storage quota usage |
| `POST /api/v1/buckets` | Create a globally unique storage bucket owned by the authenticated user |
| `GET /api/v1/buckets` | List all storage buckets owned by the authenticated user |
| `GET /api/v1/buckets/{name}` | Retrieve metadata for a bucket if owned by caller or `public_read` |
| `PATCH /api/v1/buckets/{name}` | Toggle an owned bucket between `private` and `public_read` visibility |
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
| `GET /api/v1/system/storage/stats` | Inspect live vs. dead segment bytes and compaction eligibility (admin only via `OBJECTKLOUD_ADMIN_USERNAMES`) |
| `POST /api/v1/system/storage/compact` | Compact fragmented disk segments and reclaim dead bytes (admin only via `OBJECTKLOUD_ADMIN_USERNAMES`) |
| `GET /docs` | Interactive Swagger / OpenAPI documentation |

---

## CLI & Benchmarks

Use the standalone Python SDK CLI (after `pip install -e ".[dev,sdk]"`):

```bash
objectkloud --url http://127.0.0.1:8000 register --username koushik --password strongpass
objectkloud --url http://127.0.0.1:8000 login --username koushik --password strongpass
objectkloud --token <JWT> create-bucket my-vault
objectkloud --token <JWT> upload my-vault docs/report.pdf ./report.pdf --passphrase my-secret
objectkloud --token <JWT> download my-vault docs/report.pdf ./restored.pdf --passphrase my-secret
objectkloud --token <JWT> stats
objectkloud --token <JWT> compact --force
```

Run reproducible storage and cryptography benchmarks:

```bash
python benchmarks/benchmark_storage.py
```

Latest local benchmark (`object=256 KB x 12, multipart=4 MB`, in-process `TestClient`):

| Operation | Throughput (MB/s) | Avg (ms) | P95 (ms) |
|---|---:|---:|---:|
| Single PUT (256 KB) | 51.17 | 4.89 | 3.70 |
| Full GET (256 KB) | 85.75 | 2.92 | 3.04 |
| HTTP 206 Range (64 KB) | 26.45 | 2.36 | 2.50 |
| Multipart Upload (4 MB / 1 MB parts) | 183.19 | 21.84 | 21.84 |
| AES-256-GCM Encrypt (4 MB) | 2288.33 | 1.75 | 1.75 |
| AES-256-GCM Decrypt (4 MB) | 1809.10 | 2.21 | 2.21 |

Compaction: `13.08 ms` (`1` segment compacted, `7.00 MB` reclaimed, `4.75 MB` rewritten).

---

## Running Tests & Quality Checks

Run the full test suite:

```bash
pytest -v
```

Run Ruff linting and formatting checks:

```bash
ruff check src tests benchmarks
ruff format --check src tests benchmarks
```

Run strict static type checking:

```bash
mypy src tests benchmarks
```
