# ADR-0002: Collision-Safe 64-Bit Identifier Mapping for EmbeddedDB

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** ObjectKloud Engineering

## Context

ObjectKloud stores metadata in the custom local **EmbeddedDB** engine (`embeddeddb`), whose B+ tree keys must strictly be Python signed 64-bit integers (`[-2^63, 2^63 - 1]`), and whose values must be raw `bytes`.

However, ObjectKloud domain entities are identified externally by strings—such as usernames (`"koushik"`), bucket names (`"photos"`), and object keys (`"2026/holiday/beach.png"`).

## Decision

We will map external string identifiers to internal `int64` primary keys using two foundational adapters in `objectkloud.infrastructure.embeddeddb`:

1. **`EmbeddedDBSequenceAllocator` (`_sequences` tree):** Atomically increments and persists monotonic 64-bit integer IDs per sequence name inside `EmbeddedDB` transactions.
2. **`EmbeddedDBIdentifierIndex` (`_string_to_id` tree):** Computes a deterministic signed 64-bit BLAKE2b bucket key for `f"{namespace}\x00{key}"`, stores a JSON list of exact `{"ns", "k", "id"}` entries at that bucket key, and matches on exact `(namespace, key)` equality.
3. **Single-transaction nesting guard (`EmbeddedDBManager.transaction()`):** Because `EmbeddedDB` rejects nested `db.transaction()` calls (`RuntimeError`), `EmbeddedDBManager.transaction()` joins an already-active transaction when present or opens a new one otherwise.

## Alternatives Considered

1. **Direct 64-Bit Hash Truncation (`hash(key)` or first 8 bytes of SHA-256 as direct key)**
   - *Rejected:* Under the Birthday Paradox, 64-bit hash collisions become likely around $2^{32}$ entries, and any collision silently overwrites an existing entity's metadata. Python's built-in `hash()` is also salted per process and non-deterministic across restarts.
2. **Integer-Only External APIs**
   - *Rejected:* S3-inspired object storage and personal drive UX require arbitrary string bucket names and hierarchical object paths.

## Consequences

### Positive

- **Zero silent collisions:** Even if two distinct `(namespace, key)` pairs ever produce the same 64-bit digest, both remain independently stored and resolvable in the same bucket list.
- **Namespace & prefix safety:** Separating `namespace` and `key` with a null byte (`\x00`) prevents cross-boundary collisions such as `("a/b", "c")` vs `("a", "b/c")`.
- **Clean dependency boundary:** Application services depend only on `SequenceAllocator` and `IdentifierIndex` `Protocol`s in `objectkloud.application.storage`.

### Negative / Trade-offs

- **Extra index lookup:** Resolving a string key requires reading the `_string_to_id` tree before looking up an entity by its `int64` ID in entity trees (mitigated in later milestones via compact records and caching if needed).
