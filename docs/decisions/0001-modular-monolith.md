# ADR-0001: Adopt a Modular Monolith Architecture

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** ObjectCloud Engineering

## Context

ObjectCloud is being built from the ground up as an S3-inspired, zero-knowledge object storage platform. Over future milestones, it will encompass identity and authentication, bucket and namespace management, metadata indexing via an embedded database (`EmbeddedDB`), streaming ciphertext segment storage, and S3-compatible APIs.

At Milestone 01, we must establish a backend architecture that supports clean incremental growth, strong module isolation, high testability, and future extraction of components without premature operational complexity.

## Decision

We will structure the ObjectCloud backend as a **Modular Monolith** in Python using **FastAPI**, organized into explicit architectural layers (`api`, `application`, `domain`, `infrastructure`, `core`) and future bounded-context vertical slices (`modules`):

- `core/`: Environment configuration, centralized logging, and base exception hierarchy.
- `domain/`: Pure domain models, value objects, and invariants with no framework or I/O dependencies.
- `application/`: Use-case services and explicit port (`Protocol`) boundaries using dependency inversion.
- `infrastructure/`: Concrete persistence and storage adapters (introduced in later milestones).
- `api/`: FastAPI transport layer, `/api/v1` router versioning, health probes, DI wiring, and centralized HTTP error translation.
- `modules/`: Future domain modules isolated behind clear public boundaries.

## Alternatives Considered

1. **Microservices from Day 1**
   - *Rejected:* Introducing separate services (auth service, metadata service, blob service) before domain boundaries stabilize adds network serialization, distributed tracing, deployment orchestration, and cross-service transaction complexity with no immediate benefit.
2. **Flat Layered / Script-Style FastAPI App**
   - *Rejected:* Placing configuration, business rules, and storage calls directly in FastAPI route modules leads to tight coupling, circular imports, and difficulty testing or swapping the underlying storage engine later.

## Consequences

### Positive

- **Fast local iteration and testing:** Full API and unit test suites run in-process with HTTPX `ASGITransport` and zero external service dependencies.
- **Transactional simplicity:** Future metadata updates (e.g., `EmbeddedDB`) and segment writes can coordinate cleanly inside a single process.
- **Future extraction readiness:** Because `api` and `infrastructure` depend inward on `application` and `domain` contracts, any bounded context in `modules/` can later be extracted into an independent service with minimal refactoring.

### Negative / Trade-offs

- **Discipline required:** Python does not enforce package privacy at runtime; developers and code reviews (backed by linting and tests) must prevent `api` endpoints from bypassing `application` services or importing `infrastructure` internals directly.
- **Single-process scaling initially:** Horizontal scaling of compute will require moving shared state out of process if multi-node deployment is introduced later.

### Guardrails

- Keep `main.py` limited to `create_app()` composition and ASGI entrypoint wiring.
- Keep `domain/` and `application/` free of FastAPI/Starlette imports.
- Enforce formatting, linting (`ruff`), strict typing (`mypy`), and automated tests (`pytest`) on every milestone.
