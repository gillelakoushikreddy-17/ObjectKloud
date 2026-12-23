# ObjectKloud — System Design & Engineering Handbook

ObjectKloud is an **S3-inspired, zero-knowledge personal object storage platform** built with **FastAPI**, a **custom embedded B+ tree database (`EmbeddedDB`)**, **append-only disk segment storage**, a **Python SDK/CLI**, and a **React + TypeScript + Tailwind CSS Web Drive**.

> **Core Promise:** Every file is encrypted **inside the client** (`AES-256-GCM-CHUNKED-V1`) before leaving the device. The server only ever stores ciphertext bytes and non-secret metadata — it cannot decrypt your files.

---

## 1. Elevator Pitch (For Interviews)

- **Problem:** Build a self-hostable S3-like cloud storage engine from scratch with zero-knowledge privacy, crash-safe metadata, streaming large-file I/O, and zero external infrastructure dependencies (no Postgres, no Redis, no AWS S3 required).
- **Solution:** A **single-node Modular Monolith** pairing:
  - **Custom `EmbeddedDB`** (in-process B+ tree + WAL) for metadata & atomic quota accounting.
  - **Append-only rotating disk segments** (`data/segments/segment-XXXXXX.dat`) for raw ciphertext blobs.
  - **Client-side chunked `AES-256-GCM`** (WebCrypto in browser + `cryptography` in Python SDK) for true zero-knowledge storage.
- **Result:** One Python process + one directory (`data/`) delivers full auth, 2FA, sessions, buckets, public read, multipart uploads, HTTP `Range` downloads, online compaction, share links, and a full Web Drive UI.

---

## 2. High-Level Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Clients (Zero-Knowledge Boundary)                    │
│   React/TS Web Drive (WebCrypto API)   │   Python SDK / CLI             │
│   • Passphrase lives in RAM only       │   • Byte-for-byte crypto       │
│   • Encrypts/Decrypts 1 MB chunks      │     parity with browser        │
└───────────────────────────┬────────────┴────────────────────────────────┘
                            │ HTTPS (Ciphertext + Metadata Headers Only)
                            ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                  FastAPI Modular Monolith (Single Process)              │
│   api/           → REST /api/v1, health probes, static SPA, DI, errors  │
│   application/   → Use-case services + Protocol ports (Auth, Bucket,    │
│                    Object, Multipart, Compaction, Share, Health)        │
│   domain/        → Pure entities & invariants (User, Bucket, Object,    │
│                    Multipart, ByteRange, TOTP) — zero framework imports │
│   infrastructure/→ Concrete adapters: EmbeddedDB repos,                 │
│                    LocalSegmentStorage, Scrypt, JWT, RateLimiter, SMTP  │
│   core/          → Settings (Pydantic), logging, ObjectKloudError tree  │
└──────────────────┬───────────────────────────────────┬──────────────────┘
                   │                                   │
                   ▼                                   ▼
   ┌───────────────────────────────┐   ┌──────────────────────────────────┐
   │  data/embeddeddb/ (Metadata)  │   │  data/segments/ (File Payloads)  │
   │  • 13 B+ trees + WAL + lock   │   │  • Append-only 256 MB .dat files │
   │  • Users, buckets, pointers,  │   │  • Raw ciphertext bytes ONLY     │
   │    quotas, sessions, shares   │   │  • O(1) min-heap writable pool   │
   └───────────────────────────────┘   └──────────────────────────────────┘
```

- **Strict inward dependency direction:** `api` and `infrastructure` depend on `application` (`Protocol` ports) and `domain`. Neither `domain/` nor `application/` imports FastAPI/Starlette/EmbeddedDB.
- **Swappable storage/DB adapters:** Replacing `EmbeddedDB` with Postgres or `LocalSegmentStorage` with S3/MinIO only requires new `infrastructure/` adapters — zero changes to business logic.
- **Why not a flat FastAPI app?** Keeps business rules testable in isolation, prevents circular imports, and preserves clean boundaries for future service extraction.

---

## 3. Why Modular Monolith (Instead of Microservices)?

- **Referenced ADR:** [docs/decisions/0001-modular-monolith.md](docs/decisions/0001-modular-monolith.md)
- **Avoids premature distributed overhead:** No inter-service RPC serialization, distributed transactions, service discovery, or Kubernetes orchestration before scale demands it.
- **Strong local consistency:** Object metadata writes, bucket stats updates, and user quota reservations run inside a single atomic process/transaction.
- **Fast iteration & testing:** All 89 unit + integration tests run in-process via `httpx.ASGITransport` in ~4 seconds with zero external services.
- **Extraction-ready:** Clean `Protocol` boundaries allow splitting Auth, Metadata, or Blob Storage into standalone services later if traffic grows.
- **Trade-off accepted:** Python doesn't enforce package privacy at runtime (enforced via code review, `ruff`, and `mypy --strict`); compute scales vertically on one node while tied to local `EmbeddedDB`.

---

## 4. Why Custom `EmbeddedDB` (Instead of PostgreSQL / MySQL / SQLite)?

### Why we built & used `EmbeddedDB`
- **Core learning & engineering goal:** Own the entire storage stack end-to-end (B+ tree indexing, Write-Ahead Logging, segment compaction, crash recovery, transaction semantics) instead of treating storage as a black box.
- **Zero operational dependencies:** Runs **in-process** inside the FastAPI app — no DB daemon to install, configure, network, authenticate, or maintain.
- **Ultra-low latency for local metadata:** No TCP/Unix socket round-trip, no SQL parser/query planner overhead — direct keyed B+ tree lookups in microseconds.
- **Single-directory portability:** Everything lives in `data/embeddeddb/` (plus `data/segments/`), making backups a simple snapshot of one folder.
- **Bundled as a Git submodule (`backend/embeddedDB`):** Anyone can clone and install both repos into one Python virtualenv without external servers.

### Honest Comparison: `EmbeddedDB` vs. PostgreSQL / MySQL / SQLite

| Aspect | `EmbeddedDB` (ObjectKloud) | PostgreSQL / MySQL | SQLite |
|---|---|---|---|
| **Deployment** | In-process library (zero daemon) | Separate server process | In-process library |
| **Access model** | Direct B+ tree KV (`int64 → bytes`) | Full SQL + joins + planners | Full SQL (single writer) |
| **Multi-node writes** | No (exclusive OS file lock) | Yes (networked, replicated) | No (single file lock) |
| **Concurrent writers** | Single process, serialized txns | High (MVCC) | Limited (WAL helps readers) |
| **Ad-hoc queries** | Manual secondary index trees | Built-in SQL / indexes | Built-in SQL / indexes |
| **Crash safety** | WAL + atomic transactions | Battle-tested ACID / PITR | Battle-tested ACID |
| **Best fit** | Learning internals, single-node vaults, edge/embedded | Multi-node production SaaS | Local/single-node SQL apps |

### Trade-offs we explicitly accepted
- **Single-process writer only:** Cannot run `uvicorn --workers 2` or scale horizontally across multiple EC2 instances sharing one DB.
- **Manual secondary indexing:** No SQL `WHERE` clauses — we maintain explicit index trees (`_owner_buckets`, `_bucket_objects`, `_user_sessions`, `_owner_shares`, `_bucket_uploads`).
- **64-bit integer keys only:** Required building our own collision-safe string-to-ID layer (`_string_to_id`).
- **When we would switch to PostgreSQL:** The moment we need **multi-node horizontal scaling**, **high concurrent write throughput**, **read replicas**, or **complex analytics/SQL queries** — and because of our `Protocol` ports, swapping `infrastructure/embeddeddb/` for Postgres requires zero changes to `domain/` or `application/`.

---

## 5. How `EmbeddedDB` Works Inside ObjectKloud

- **Referenced ADR:** [docs/decisions/0002-embeddeddb-id-mapping.md](docs/decisions/0002-embeddeddb-id-mapping.md)
- **Constraint:** `EmbeddedDB` B+ tree keys must be **signed 64-bit integers** (`[-2^63, 2^63 - 1]`), and values must be raw `bytes` (we serialize domain records as JSON bytes via `codec.py`).
- **13 Exact B+ Trees Used:**
  - **Core entity trees:** `users`, `buckets`, `objects`, `multipart_uploads`, `sessions`, `shares`.
  - **Secondary index trees:** `_owner_buckets`, `_bucket_objects`, `_bucket_uploads`, `_user_sessions`, `_owner_shares`.
  - **System mapping trees:** `_sequences` (atomic monotonic `int64` IDs), `_string_to_id` (string → `int64` resolution).
- **Collision-Safe String-to-ID Mapping (`_string_to_id`):**
  - Why NOT `hash(key)`? Python's `hash()` is randomized per process (non-deterministic across restarts).
  - Why NOT raw 64-bit truncated SHA-256? Birthday Paradox makes collisions possible around $2^{32}$ keys — silently overwriting metadata!
  - **Our solution:** Compute a deterministic signed 64-bit **BLAKE2b** digest of `f"{namespace}\x00{key}"` (null-byte delimiter prevents `("a/b", "c")` colliding with `("a", "b/c")`), store a **list of exact `{"ns", "k", "id"}` entries** at that bucket key, and match strictly by exact `(namespace, key)` equality.
- **Transaction Nesting Guard (`EmbeddedDBManager.transaction()`):**
  - `EmbeddedDB` rejects nested `db.transaction()` calls (`RuntimeError`).
  - `EmbeddedDBManager.transaction()` checks if `_active_transaction` is already active — joining it if present, or opening a new transaction otherwise.
- **Lifecycle & Readiness:**
  - `EmbeddedDBManager.open()` acquires an exclusive OS file lock (`embeddeddb.lock`).
  - `/health/ready` checks `is_open` and `not is_poisoned` (distinguished from `/health/live`, which is constant-time zero-I/O).

---

## 6. Storage Engine Design (Why Files Are NOT Stored in the Database)

- **Separation of Metadata vs. Blobs (same principle as S3, HDFS, Haystack):**
  - Putting 500 MB videos inside a B+ tree destroys cache locality, bloats WAL writes, and causes severe write amplification.
  - **Metadata (`data/embeddeddb/`)** holds tiny JSON records with physical pointers: `(segment_id, offset, length, sha256)`.
  - **Payloads (`data/segments/`)** hold raw appended ciphertext bytes inside rotating **`256 MB` `.dat` segment files** (`segment-000001.dat`, `segment-000002.dat`, ...).
- **Append-Only Local Segment Storage (`LocalSegmentStorage`):**
  - **No millions of tiny files:** Solves the classic filesystem inode exhaustion & metadata bottleneck (Facebook Haystack principle).
  - **$O(1)$ Writable Segment Pool:** Tracks non-full segments in a min-heap (`_writable_heap`) protected by `_pool_lock` and a `_busy_segments` set so concurrent uploads write to separate segment files safely without locking each other out.
  - **Crash-Safe Writes (`_LocalSegmentWriteSession`):**
    1. Streams chunks sequentially straight to disk while updating a streaming **SHA-256** digest.
    2. On `commit()`: calls `flush()` + `os.fsync(fd)` **before** returning the pointer to commit into `EmbeddedDB`.
    3. On `abort()` (error or disconnect): seeks back to `start_offset` and `truncate()`s partial garbage bytes.
- **Why Online Segment Compaction Exists:**
  - Deleting/overwriting an object removes its metadata pointer from `EmbeddedDB` immediately, leaving **dead bytes** inside the append-only `.dat` segment file.
  - `CompactionService` scans live extents from `objects` and `multipart_uploads`, calculates per-segment `dead_ratio`, and (when `dead_ratio >= compaction_min_dead_ratio`, default `0.25`, or `force=True`) copies **only live records** into new segments, **atomically rebinds pointers** using compare-and-swap (`update_extents_if_unchanged` / `update_part_extents_if_unchanged` so concurrent overwrites/deletes aren't clobbered!), and deletes the obsolete segment files to reclaim disk space.

---

## 7. Zero-Knowledge Encryption Protocol (`AES-256-GCM-CHUNKED-V1`)

- **Design goal:** Server **never** sees plaintext file bytes, file encryption keys, or the user's vault passphrase.
- **Browser & Python SDK parity:** [frontend/src/lib/crypto.ts](frontend/src/lib/crypto.ts) is byte-for-byte compatible with [src/objectkloud_sdk/crypto.py](src/objectkloud_sdk/crypto.py) (enforced by automated tests in `tests/integration/test_web_ui.py`).
- **Cryptographic parameters:**
  - **KDF:** `PBKDF2-HMAC-SHA256` with **16-byte random salt**, default **200,000 iterations** → derives a 256-bit AES key.
  - **Chunking:** Plaintext split into **`1 MB` chunks** (`1,048,576` bytes).
  - **Cipher:** `AES-256-GCM` with **128-bit (16-byte) authentication tag** per chunk.
  - **Deterministic Nonce (12 bytes):** `8-byte random nonce_prefix || uint32be(chunk_index)` — prevents nonce reuse across chunks and across files (fresh random prefix per object).
  - **AAD (5 bytes):** `uint32be(chunk_index) || uint8(is_last ? 1 : 0)` — cryptographically prevents **chunk reordering**, **chunk splicing**, and **EOF truncation attacks** (an attacker cannot silently chop off the last chunk of a file!).
  - **Metadata stored on server:** Only non-secret envelope JSON (`algorithm`, `kdf`, `salt`, `iterations`, `nonce_prefix`, `chunk_size`) in `X-ObjectKloud-Encryption` header.
- **Vault Passphrase Lifecycle (Web UI):**
  - Entered **once per session** after login.
  - Stored **strictly in React RAM state** — never written to `localStorage`, `sessionStorage`, cookies, or sent to the server.
  - Locking the vault / signing out clears the passphrase and revokes all cached `blob:` URLs from RAM.

---

## 8. End-to-End Data Flows (Including the 3 Chunk Sizes!)

### The Three Different "Chunk" Sizes (Common Interview Question)

| Layer | Size | Where | Purpose |
|---|---:|---|---|
| **Encryption frame** | `1 MB` (+ 16 B tag) | Browser / SDK | Authenticated AES-256-GCM crypto unit |
| **Multipart HTTP part** | `5 MB` (`5 × 1 MB` frames) | Client → Server | One `PUT .../parts/{n}` request (fewer round-trips, resumable) |
| **Server stream buffer** | `64 KB` | Server RAM | Tiny I/O buffer for streaming reads/downloads & compaction |

### Upload Flow (Large Files `> 5 MB`)
- Browser derives AES-256 key (`PBKDF2`, 200k rounds) and calls `POST /api/v1/buckets/{bucket}/uploads`.
- Encrypts **5 × 1 MB chunks at a time** (streaming batch — peak browser RAM stays **~10 MB**, never buffering a whole 500 MB video!).
- Sends each `~5 MB + 80 B` batch via `PUT .../parts/{part_number}` (FastAPI streams incoming socket bytes straight into `data/segments/`).
- Calls `POST .../complete` with `{ part_number, etag }` list → server validates ETags, computes composite ETag, atomically commits object metadata + updates bucket stats + reserves user quota.
- On cancel/error, calls `DELETE .../uploads/{upload_id}` to clean up the upload session.
- **Small files (`≤ 5 MB`):** Single `PUT /api/v1/buckets/{bucket}/objects/{key}` with `X-ObjectKloud-Encryption` header.

### Download, Video Playback & Seeking Flow
- **Images (`≤ 15 MB`):** Auto-decrypted in background to render gallery thumbnails and cached in `previewCacheRef` (RAM).
- **Videos & large text files:** **Never** auto-downloaded — fetched only when clicked.
- **Current playback behavior:** Frontend sends a full `GET` (server streams raw ciphertext in `64 KB` chunks; HTTP `Range` / `206` *is* supported by the backend for SDK/API clients). Browser decrypts all `1 MB + 16 B` frames using strict `pending.length > frameSize` re-framing (to authenticate EOF with `is_last = 1`) into an in-memory `blob:` URL.
- **Jumping to the middle of a video (seeking):** Because the decrypted `Blob` is already in browser RAM, seeking is **instant** and makes **zero** database/server requests (reopening the same file in the same session also hits `previewCacheRef`).
- **Large text files:** Currently decrypts the whole file into RAM, then displays the first **256 KB** preview in the Lightbox.

---

## 9. Security, Auth & Multi-Tenancy

- **Password hashing:** `scrypt` via `ScryptPasswordHasher` (never plaintext or fast hashes like SHA-256/MD5).
- **Stateless + revocable auth:** HS256 JWT bearer tokens carrying `token_version` + `session_id`:
  - Changing password or clicking **"Log out all devices"** bumps `token_version`, immediately invalidating all old JWTs.
  - Per-device session tracking (`sessions` + `_user_sessions` trees) allows revoking individual devices remotely.
- **Email verification (OTP):** 6-digit code with expiry (`15 min`), resend cooldown (`60s`), max attempts lockout (`5`), and non-enumerating resend responses. Without SMTP configured in dev, prints `[DEV EMAIL]` code to terminal.
- **Two-Factor Authentication (2FA):** RFC 6238 **TOTP** (compatible with Google Authenticator, Authy, 1Password); login prompts for code when `totp_required` is returned.
- **Rate limiting:** In-memory `SlidingWindowRateLimiter` keyed by client IP (or `user_id:ip` for sensitive actions); honors `X-Forwarded-For` only when `OBJECTKLOUD_TRUST_PROXY_HEADERS=true`.
- **Bucket isolation:** Strict ownership checks on write/delete/list; `public_read` buckets allow cross-user read-only access (still encrypted if zero-knowledge!).
- **Share links:** Expiring, optionally password-protected links (`/api/v1/public/shares/{share_id}/download`) that stream raw ciphertext + download counter, keeping zero-knowledge intact.
- **HTTP hardening:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS in production, strict Content-Type regex sanitization.
- **Secret separation:** `OBJECTKLOUD_SECRET_KEY` signs auth JWTs **only** — it is never used for file encryption.

---

## 10. Frontend Architecture (`frontend/` → `src/objectkloud/web/`)

- **Stack:** React 19 + TypeScript (`strict: true`) + Vite 8 + Tailwind CSS v4 + Lucide icons.
- **Built into `src/objectkloud/web/`** (`base: "/static/"`), served directly by FastAPI at `/` and `/drive` — **no Node.js needed to run in production**.
- **Runtime API prefix injection:** FastAPI injects `api_v1_prefix` into `<meta name="objectkloud-api-prefix">` on serve.
- **Local non-sensitive preferences (`localStorage`):** Theme, accent color, sort/view mode, starred refs, recent history, tags, descriptions, and notifications — **never** passwords, JWTs, or vault passphrases.
- **Stale-state safety:** `AppContext` tracks `objectsBucket` alongside `objects` and clears objects immediately on bucket switch to eliminate cross-bucket thumbnail 404 races.

---

## 11. Running on EC2 / Production Deployment Notes

- **Where data lives (no AWS S3 needed):** The EC2 instance's **EBS disk** *is* the storage (`data/embeddeddb/` for metadata, `data/segments/` for encrypted files). Mount a persistent EBS volume and schedule **EBS snapshots** (terminating the instance without keeping EBS deletes all data!).
- **HTTPS is mandatory:** Browser WebCrypto (`crypto.subtle`) is **disabled** on plain `http://<public-ip>:8000` (only works on `localhost`/`127.0.0.1` or `https://`). Put **Caddy** (auto TLS) or **Nginx + Certbot** in front of Uvicorn.
- **Run 1 worker only (`--workers 1`):** `EmbeddedDB` holds an exclusive OS file lock — multiple workers will fail on startup.
- **Nginx upload size:** Default `client_max_body_size` is `1m`; raise it to `110m` with `proxy_request_buffering off;`.
- **Production guards enforced by `config.py` (`OBJECTKLOUD_APP_ENV=production`):**
  - `OBJECTKLOUD_DEBUG=false`
  - `OBJECTKLOUD_SECRET_KEY` ≥ 32 chars with **no** placeholder markers (`dev`, `test`, `change`, `replace`, `insecure`, `default`, `secret`)
  - `OBJECTKLOUD_REQUIRE_EMAIL_VERIFICATION=true`
  - `OBJECTKLOUD_SMTP_HOST` configured
  - `OBJECTKLOUD_TRUST_PROXY_HEADERS=true` behind reverse proxy
- **Process manager:** Run under `systemd` (`Restart=always`), binding Uvicorn to `127.0.0.1:8000`, exposing only ports `22 / 80 / 443` in the Security Group.

---

## 12. Known Bottlenecks, Limits & Future Scaling Path

- **Video playback start time & RAM:** Whole video decrypts into RAM before playback. *Upgrade path:* Service Worker `206 Partial Content` proxy that fetches and decrypts only requested `1 MB` chunks on demand (backend already supports HTTP `Range`!).
- **Large text preview:** Downloads/decrypts entire file before slicing first 256 KB. *Upgrade path:* Fetch/decrypt only chunk `0` (`Range: bytes=0-1048591`).
- **Upload parallelism:** Multipart `5 MB` parts upload sequentially (1 at a time). *Upgrade path:* Upload 2–4 parts concurrently.
- **Unbounded `previewCache`:** Decrypted blobs stay in browser RAM until vault lock/sign-out. *Upgrade path:* Add an LRU byte-size cap.
- **Single-node scaling ceiling:** `EmbeddedDB` lock + local disk cap throughput to one host. *Multi-node upgrade path:*
  - Replace `infrastructure/embeddeddb/` with **PostgreSQL** (metadata) + **Redis** (shared rate limiter / sessions).
  - Replace `LocalSegmentStorage` with **replicated object nodes / erasure coding** behind a load balancer.

---

## 13. Rapid-Fire System Design Interview Q&A

- **Q: How do you guarantee zero-knowledge encryption?**
  - Keys are derived client-side (`PBKDF2-SHA256`, 200k rounds), encryption runs in browser/SDK (`AES-256-GCM-CHUNKED-V1`), passphrase stays in RAM only, and the server only stores ciphertext + public envelope metadata (`salt`, `iterations`, `nonce_prefix`, `chunk_size`).
- **Q: How do you prevent an attacker from truncating or reordering encrypted chunks?**
  - Each chunk's 5-byte AAD binds `uint32be(chunk_index)` and `uint8(is_last)`. Reordering, dropping, or chopping the final chunk fails GCM tag verification immediately.
- **Q: Why not store files directly in `EmbeddedDB`?**
  - Large blobs bloat the B+ tree and WAL and hurt cache locality. Separating metadata (`EmbeddedDB`) from raw ciphertext (`256 MB` append-only `.dat` segments) mirrors S3 / Haystack designs.
- **Q: How do you reclaim disk space after deletes in append-only segments?**
  - Online `CompactionService` copies live extents into new segments, atomically swaps pointers using compare-and-swap (preventing races with concurrent writes/deletes), and deletes fragmented segment files.
- **Q: Why map strings to `int64` with BLAKE2b + exact list check instead of `hash(key)`?**
  - `hash()` changes every process restart, and raw 64-bit truncation risks silent collisions (Birthday Paradox). Storing exact `{"ns", "k", "id"}` entries inside the BLAKE2b bucket guarantees **zero silent collisions** and null-byte namespace isolation.
- **Q: How do you prevent concurrent uploads from exceeding a user's storage quota?**
  - Quota checks/adjustments happen atomically inside `EmbeddedDBManager.transaction()` with `flush() + fsync()` on disk segments before metadata commit.
- **Q: How do you handle a failed mid-upload?**
  - Single upload `abort()` truncates the segment back to `start_offset` and releases the segment lock. Multipart failure aborts the upload session via `DELETE .../uploads/{upload_id}`.
- **Q: How does "Log out all devices" work with stateless JWTs?**
  - Each JWT embeds `token_version` (and `session_id`); logout-all bumps the user's `token_version` in `EmbeddedDB` and deletes active sessions, instantly invalidating all issued tokens.
- **Q: Why `1 MB` crypto chunks, `5 MB` HTTP parts, and `64 KB` server buffer?**
  - `1 MB` bounds crypto memory & enables future Range decryption; `5 MB` reduces HTTP round-trips on uploads while staying resumable; `64 KB` keeps FastAPI server RAM flat across concurrent streams.
- **Q: How would you scale this to 10M users?**
  - Swap `EmbeddedDB` → sharded PostgreSQL (via existing `Protocol` ports), in-memory rate limiter → Redis, single disk segments → distributed replicated storage nodes / erasure coding, and serve static frontend from a CDN.

---

## 14. Installation & Running Locally

1. **Clone with the `embeddedDB` submodule:**

```bash
git clone --recurse-submodules https://github.com/gillelakoushikreddy-17/ObjectKloud.git
cd ObjectKloud
```

*(If you already cloned without `--recurse-submodules`, run `git submodule update --init --recursive`.)*

2. **Create and activate a Python 3.11+ virtual environment:**

```bash
python3 -m venv .venv
source .venv/bin/activate  # Windows PowerShell: .venv\Scripts\Activate.ps1
```

3. **Install the bundled `embeddedDB` engine and ObjectKloud:**

```bash
pip install -e ./backend/embeddedDB
pip install -e ".[dev]"
```

4. **Optional `.env` setup** *(without `.env`, signup OTP prints to the uvicorn terminal; `data/` starts empty on every fresh clone)*:

```bash
cp .env.example .env
```

5. **Run the server** *(no Node.js needed — built UI is already in `src/objectkloud/web/`)*:

```bash
uvicorn objectkloud.main:app --reload --port 8000
```

- Web Drive UI: **http://127.0.0.1:8000** (also `/drive`)
- Interactive OpenAPI Docs: **http://127.0.0.1:8000/docs**

---

## 15. Directory Structure

```text
ObjectKloud/
├── backend/embeddedDB/          # Git submodule: custom EmbeddedDB B+ tree engine
├── frontend/                    # React 19 + TS + Tailwind v4 + Lucide source
├── src/
│   ├── objectkloud/
│   │   ├── main.py              # App factory, middleware, lifespan
│   │   ├── core/                # config.py, exceptions.py, logging.py
│   │   ├── domain/              # Pure models & invariants
│   │   ├── application/         # Use-case services & Protocol ports
│   │   ├── infrastructure/      # embeddeddb/, storage/segments.py, security/, email/
│   │   ├── api/                 # v1 endpoints, health probes, web.py, DI, errors
│   │   └── web/                 # Built Vite SPA served by FastAPI
│   └── objectkloud_sdk/         # Zero-knowledge Python SDK & CLI
├── benchmarks/                  # Storage & crypto benchmark script
├── docs/                        # Architecture overview & ADRs (0001, 0002)
├── tests/                       # Unit & integration test suites (89 tests)
├── .env.example
└── pyproject.toml
```

---

## 16. API Endpoints Summary

| Group | Endpoints |
|---|---|
| **Web UI & Probes** | `GET /`, `GET /drive`, `GET /health/live`, `GET /health/ready`, `GET /docs` |
| **Auth & Security** | `POST /api/v1/auth/register`, `verify-email`, `resend-verification`, `login`, `change-password`, `request-email-change`, `confirm-email-change`, `2fa/setup`, `2fa/enable`, `2fa/disable`, `logout-all`; `GET /auth/me`, `GET /auth/sessions`, `DELETE /auth/sessions/{id}`, `DELETE /auth/me` |
| **Buckets** | `POST/GET /api/v1/buckets`, `GET /buckets/public`, `GET/PATCH/DELETE /buckets/{name}` |
| **Objects** | `GET /buckets/{name}/objects`, `PUT/HEAD/GET/DELETE /buckets/{name}/objects/{key}` (supports HTTP `Range` / `206`) |
| **Multipart** | `POST/GET /buckets/{name}/uploads`, `GET/DELETE .../uploads/{id}`, `PUT .../parts/{n}`, `POST .../complete` |
| **Sharing** | `POST /buckets/{name}/shares`, `GET /shares`, `DELETE /shares/{id}`, `GET /public/shares/{id}`, `GET /public/shares/{id}/download` |
| **Admin & System** | `GET /api/v1/system/info`, `GET /system/status`, `GET /storage/stats`, `POST /storage/compact` |

---

## 17. CLI, Benchmarks & Tests

- **Python SDK CLI** (after `pip install -e ".[dev,sdk]"`):

```bash
objectkloud --url http://127.0.0.1:8000 register --username koushik --password strongpass
objectkloud --url http://127.0.0.1:8000 login --username koushik --password strongpass
objectkloud --token <JWT> create-bucket my-vault
objectkloud --token <JWT> upload my-vault docs/report.pdf ./report.pdf --passphrase my-secret
objectkloud --token <JWT> download my-vault docs/report.pdf ./restored.pdf --passphrase my-secret
objectkloud --token <JWT> stats
objectkloud --token <JWT> compact --force
```

- **Benchmarks (`object=256 KB × 12, multipart=4 MB`, in-process `TestClient`):**

| Operation | Throughput (MB/s) | Avg (ms) | P95 (ms) |
|---|---:|---:|---:|
| Single PUT (256 KB) | 51.17 | 4.89 | 3.70 |
| Full GET (256 KB) | 85.75 | 2.92 | 3.04 |
| HTTP 206 Range (64 KB) | 26.45 | 2.36 | 2.50 |
| Multipart Upload (4 MB / 1 MB parts) | 183.19 | 21.84 | 21.84 |
| AES-256-GCM Encrypt (4 MB) | 2288.33 | 1.75 | 1.75 |
| AES-256-GCM Decrypt (4 MB) | 1809.10 | 2.21 | 2.21 |

- Compaction: `13.08 ms` (`1` segment compacted, `7.00 MB` reclaimed, `4.75 MB` rewritten).

- **Quality Checks:**

```bash
pytest -v
ruff check src tests benchmarks
ruff format --check src tests benchmarks
mypy src tests benchmarks
```
