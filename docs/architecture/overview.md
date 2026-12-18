# ObjectCloud — Architecture Overview (Milestone 01)

## 1. Why a Modular Monolith?

ObjectCloud is designed as a **Modular Monolith** rather than an early set of microservices or an unstructured CRUD script collection:

- **Clear module boundaries without network tax:** Zero-knowledge object storage demands tight transactional coordination between metadata indexing, quota enforcement, and ciphertext segment writes. Running inside a single process avoids distributed consensus overhead and partial-failure complexity at this stage.
- **Explicit internal contracts:** Separating API, Application, Domain, and Infrastructure behind explicit interfaces (`Protocol` ports) makes individual modules straightforward to replace, test in isolation, or extract into standalone services later if scaling characteristics demand it.
- **Low operational footprint:** A single ASGI deployable keeps local development, testing, and deployment deterministic while enforcing strict architectural boundaries.

---

## 2. Layer Responsibilities

| Layer | Package | Responsibilities | Allowed Dependencies |
|---|---|---|---|
| **API / Presentation** | `objectcloud.api` | FastAPI routers, URL versioning (`/api/v1`), probe endpoints (`/health/live`, `/health/ready`), Pydantic request/response schemas, DI wiring (`dependencies.py`), and HTTP exception mapping (`exception_handlers.py`). | `application`, `core`, `domain` |
| **Application / Service** | `objectcloud.application` | Use-case orchestration, application lifecycle/readiness state (`ReadinessState`, `HealthService`), and port definitions (`Protocol` interfaces) for external systems. | `domain`, `core` |
| **Domain** | `objectcloud.domain` | Pure business entities, value objects, domain invariants, and domain rules with zero web or storage framework imports. | Python stdlib (and shared pure types) |
| **Infrastructure** | `objectcloud.infrastructure` | Concrete implementations of application ports (future EmbeddedDB metadata repositories, local/segment object stores, cryptographic helpers). | `application`, `domain`, `core` |
| **Core** | `objectcloud.core` | Environment configuration (`Settings`), centralized logging (`configure_logging`), and framework-agnostic exception hierarchy (`ObjectCloudError`). | Python stdlib, `pydantic-settings` |
| **Modules** | `objectcloud.modules` | Bounded-context vertical slices (e.g., future `identity`, `buckets`, `objects`) organizing module-specific API, application, and domain slices cleanly. | Explicit public module interfaces |

---

## 3. Dependency Direction

All dependencies point **inward** toward the Domain and Application layers. The API and Infrastructure layers both depend on Application interfaces/services, while Domain and Application never import FastAPI, HTTPX, or storage drivers directly.

```mermaid
flowchart TB
    API["API / Presentation Layer<br/>(objectcloud.api)"]
    APP["Application / Service Layer<br/>(objectcloud.application)"]
    DOM["Domain Layer<br/>(objectcloud.domain)"]
    INFRA["Infrastructure Layer<br/>(objectcloud.infrastructure)"]
    CORE["Core Shared Foundations<br/>(objectcloud.core)"]

    API --> APP
    API --> DOM
    API --> CORE
    APP --> DOM
    APP --> CORE
    INFRA -.->|"implements ports defined in"| APP
    INFRA --> DOM
    INFRA --> CORE
```

This **Dependency Inversion** ensures:
- Business rules and use cases can be unit-tested without ASGI, HTTP, or disk I/O.
- Storage backends or web transport details can be swapped without modifying domain logic.

---

## 4. Request Lifecycle

How an HTTP request travels through ObjectCloud:

```mermaid
sequenceDiagram
    participant Client
    participant ASGI as FastAPI / Uvicorn
    participant Router as API Router & Endpoint
    participant DI as api/dependencies.py
    participant Service as Application Service
    participant Handlers as api/exception_handlers.py

    Client->>ASGI: HTTP Request (e.g. GET /health/ready or /api/v1/system/info)
    ASGI->>Router: Match route via centralized register_routers()
    Router->>DI: Resolve Settings & ReadinessState from app.state
    DI-->>Router: Inject HealthService
    Router->>Service: Invoke application method (e.g. check_readiness())
    alt Success
        Service-->>Router: Immutable dataclass result
        Router-->>Client: Typed Pydantic JSON response (200 / 503)
    else ObjectCloudError / Validation / Unhandled Error
        Service-->>Handlers: Raise ObjectCloudError or unexpected Exception
        Handlers-->>Client: Standardized ErrorResponse JSON envelope
    end
```

1. **Initialization (`create_app()`):** Loads `Settings`, configures centralized logging, initializes `ReadinessState`, attaches state to `app.state`, registers centralized exception handlers, and mounts `/health/*` and `/api/v1/*` routers.
2. **Routing & DI:** Incoming requests are dispatched by FastAPI to endpoint functions whose dependencies (`HealthServiceDep`, `SettingsDep`) are injected from `app.state`.
3. **Application Execution:** Endpoints pass validated inputs to Application services (`HealthService`) and receive framework-agnostic result objects.
4. **Response / Exception Translation:** Endpoints serialize results into Pydantic response models. Any raised `ObjectCloudError`, `RequestValidationError`, `StarletteHTTPException`, or unexpected `Exception` is intercepted by `register_exception_handlers()` and formatted consistently without leaking internal details.

---

## 5. Future Integration: EmbeddedDB & Object Storage

Milestone 01 intentionally omits databases, authentication, encryption, and object storage. ObjectCloud will **not** use a predefined third-party database (such as PostgreSQL, SQLite, or an ORM); instead, upcoming milestones will integrate the custom local **`embeddeddb`** engine (`/Users/g.saikrishnareddy/Projects/embeddeddb`, already present in `.venv`) without breaking existing layer boundaries:

1. **Ports in Application / Modules:** Define explicit `Protocol` interfaces (e.g., metadata index repositories, sequence allocators, and segment storage ports) in the application layer.
2. **Custom `EmbeddedDB` Adapter in Infrastructure:** Implement metadata indexing in `objectcloud.infrastructure` on top of `EmbeddedDB`'s verified API—using named B+ trees (`create_tree` / `get_or_create_tree`), signed 64-bit integer keys, serialized `bytes` values, and atomic `transaction()` blocks—while managing `EmbeddedDB.open()` / `close()` (and its `embeddeddb.lock` single-process lock + WAL recovery) cleanly inside FastAPI `lifespan`.
3. **Ciphertext Segment Storage in Infrastructure:** Stream client-encrypted ciphertext chunks to dedicated segment storage on disk (keeping large object payloads out of metadata B+ tree pages and never storing plaintext keys on the server).
4. **Readiness Integration:** Extend `ReadinessState` / `HealthService` to reflect real `EmbeddedDB` initialization (`is_open` / `is_poisoned`) once the database milestone is introduced, keeping `/health/live` zero-I/O and constant-time.
