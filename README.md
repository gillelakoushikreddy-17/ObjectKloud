# ObjectCloud

ObjectCloud is an S3-inspired, zero-knowledge object storage platform built with Python and FastAPI. It is engineered for long-term evolution into a secure, high-throughput storage system where client-side cryptography keeps plaintext data and file encryption keys off the server.

> **Current Stage:** Milestone 01 — Backend Architecture Foundation (Modular Monolith skeleton, configuration, logging, centralized exception handling, dependency injection, health probes, and test/lint/type tooling).

---

## Architecture Overview

ObjectCloud uses a **Modular Monolith** architecture with strict inward dependency direction across five core layers:

1. **API / Presentation Layer (`src/objectcloud/api/`)**: FastAPI routers, versioned `/api/v1` endpoints, probe endpoints (`/health/live`, `/health/ready`), Pydantic request/response schemas, dependency injection providers, and exception-to-HTTP translation.
2. **Application / Service Layer (`src/objectcloud/application/`)**: Framework-agnostic use cases and application services (`HealthService`, `ReadinessState`) coordinating workflows and consuming infrastructure ports via dependency inversion.
3. **Domain Layer (`src/objectcloud/domain/`)**: Pure business entities, value objects, and domain invariants (expanded in upcoming milestones without framework coupling).
4. **Infrastructure / Persistence Layer (`src/objectcloud/infrastructure/`)**: Concrete adapters for future persistence and storage subsystems (such as EmbeddedDB metadata stores and raw segment object stores).
5. **Core Configuration & Shared Components (`src/objectcloud/core/`)**: Environment-based `Settings`, centralized `logging`, and framework-agnostic `ObjectCloudError` hierarchy.
6. **Bounded-Context Modules (`src/objectcloud/modules/`)**: Cohesive vertical feature slices added as domain capabilities are introduced.

See [docs/architecture/overview.md](docs/architecture/overview.md) and [docs/decisions/0001-modular-monolith.md](docs/decisions/0001-modular-monolith.md) for detailed design rationale.

---

## Directory Structure

```text
ObjectCloud/
├── src/
│   └── objectcloud/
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
│       │   └── health.py
│       ├── infrastructure/
│       │   └── __init__.py
│       └── modules/
│           └── __init__.py
├── tests/
│   ├── __init__.py
│   ├── conftest.py
│   ├── unit/
│   │   ├── __init__.py
│   │   ├── test_config.py
│   │   ├── test_health_service.py
│   │   └── test_logging.py
│   └── integration/
│       ├── __init__.py
│       ├── test_app_init.py
│       ├── test_exception_handling.py
│       ├── test_health_endpoints.py
│       └── test_routing.py
├── docs/
│   ├── architecture/
│   │   └── overview.md
│   └── decisions/
│       └── 0001-modular-monolith.md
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

2. Install ObjectCloud in editable mode with development dependencies:

```bash
pip install -e ".[dev]"
```

3. Optional environment file setup:

```bash
cp .env.example .env
```

---

## Running the Application

Start the ASGI server using Uvicorn:

```bash
uvicorn objectcloud.main:app --reload --port 8000
```

Or using the explicit application factory:

```bash
uvicorn objectcloud.main:create_app --factory --reload --port 8000
```

### Available Endpoints (Milestone 01)

| Method & Path | Purpose |
|---|---|
| `GET /health/live` | Liveness probe confirming the application process is responsive |
| `GET /health/ready` | Readiness probe confirming application initialization is complete and not shutting down |
| `GET /api/v1/system/info` | Non-sensitive service metadata under the versioned v1 API |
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
