# Akinwumi Database and Data-Integrity Review

Review target: `feat/adaptive-multilaptop-runtime`  
Review baseline: `cbca1ebb26a8f34cc303aa84676e5441acedfc2a`  
Date: 2026-12-22  
Status: **Memory isolation, owner-scoped project/preview access, transaction-client binding, UUID audit IDs, preview capability expiry/revocation, compare-and-set preview lifecycle transitions, and refresh-session identity binding are implemented on the development branch. Regression coverage has been added for tenant access, preview stop/refresh races, and auth identity mismatches. CI for the newest code changes is in progress; do not treat this review as a final release sign-off.**

## Scope

Reviewed the PostgreSQL abstraction, project persistence ownership checks, the memory tenant-scope helper, and the memory engine's process-local and RAG storage paths. This is a source review with live PostgreSQL integration coverage in CI; it is not a production penetration test.

## Findings

### P0/P1 — Process-local long-term memory is not partitioned by authenticated user

**Evidence:** `src/core/memoryEngine.ts` stores facts, preferences, negative constraints, decisions, experiences, failures, successes, procedures, and environment data in singleton-level Maps/Sets. Accessors such as `getAllFacts()`, `getAllPreferences()`, `getDecisionMemory()`, and `getAllProcedures()` return the full process-local collection. `loadFromCloud()` queries Firestore for the current UID but merges the result into those same shared collections; it does not clear or partition them by UID. `syncToCloud()` writes with the current UID, but the in-memory keys themselves are not UID-scoped.

**Risk:** In a server process or shared runtime where authenticated users can change, data loaded or written for one user can remain visible through the singleton accessors to another user. The RAG path is materially better: it requires an owner ID and filters keyword chunks by owner, and Qdrant search receives the owner ID.

**Required remediation:** Partition every persistent memory tier and its accessors by verified principal (or instantiate isolated memory contexts per principal). On identity change, never expose a previous principal's in-memory state. Add two-user isolation tests that interleave writes, reads, cloud loads, and sign-out/sign-in transitions. Do not treat client-supplied owner IDs as authentication; derive the owner from the server-verified session.

### P1 — Generic PostgreSQL reads do not enforce tenant ownership in SQL

**Evidence:** `PostgresPlatform.findById()` selects `studio_records` and `memory_items` by record ID alone. `PostgresPlatform.query()` selects up to 100 rows from each table without an owner predicate and only then applies an optional JavaScript filter.

**Risk:** The generic persistence boundary does not enforce tenant isolation. A caller that omits or incorrectly implements a filter can read another owner's records. Filtering after a global fetch also unnecessarily moves other tenants' data into application memory, and the fixed 100-row limit can cause incomplete tenant results.

**Required remediation:** Introduce owner-scoped read methods (for example, `findByIdForOwner(table, id, ownerId)` and `listForOwner(table, ownerId, cursor, limit)`) with SQL predicates on `owner_user_id`. Require a verified owner for private memory/studio records. Keep any cross-tenant administrative query separate, explicitly authorized, and auditable. Add SQL-level tests proving that tenant A cannot read tenant B's records even when IDs are known.

### P1 — PostgreSQL transaction callback does not receive or bind the transaction client

**Evidence:** `PostgresPlatform.transaction(callback)` opens a client and issues `BEGIN`, but invokes `callback()` without passing that client. The generic repository methods use `this.pool.query()`, not the checked-out transaction client.

**Risk:** Database operations performed by the callback through the repository can execute on other pooled connections, outside the transaction. The method can therefore report a commit/rollback while the callback's writes were not actually part of that transaction.

**Required remediation:** Make the transaction context explicit and pass a transaction-scoped repository/client to the callback; ensure all queries inside it use the same checked-out client. Audit and migrate every transaction caller before changing the API. Add integration tests where a deliberate failure proves all writes roll back and a successful transaction commits atomically.

### P2 — Generic record IDs use non-cryptographic randomness and conflict updates can overwrite

**Evidence:** `PostgresPlatform.insert()` constructs IDs using `Math.random()`. For `studio_records` and `memory_items`, the insert SQL uses `ON CONFLICT (id) DO UPDATE`.

**Risk:** An ID collision (or a future caller-controlled ID change) can turn an insert into an overwrite. The upsert can modify a row that already exists rather than reporting an integrity conflict. The collision probability is low, but destructive conflict behavior is unnecessary for create-only semantics.

**Required remediation:** Use collision-resistant IDs generated by a cryptographic UUID source and make create operations fail on primary-key conflict. If an upsert is needed, expose it as a separate method with an explicit owner predicate and expected-version/concurrency condition.

### P2 — Anonymous owner defaults weaken private-record guarantees

**Evidence:** The durable insert path defaults missing studio and memory owners to `anonymous`; the memory table schema also defaults `owner_user_id` to `anonymous`.

**Risk:** Missing authentication context can be converted into a successful write under a shared owner label rather than failing closed. This complicates ownership guarantees and can group unrelated anonymous writes together.

**Required remediation:** Require a verified owner for private memory and studio writes. Keep anonymous/public data in a distinct explicitly public table or scope, not as an implicit fallback for private data.

### P2 — Project lookup APIs rely on callers to enforce ownership

**Evidence:** `ProjectPersistenceService.getProjectById()` queries by project ID without owner in SQL. The upsert path does perform a subsequent owner comparison, and project listing supports an owner predicate for non-admin requests. Preview-session write paths also compare the project owner.

**Risk:** The lookup API returns an owner-bearing record to its caller before any ownership decision. It is safe only when every call site performs a server-side owner check before returning project content to a user.

**Required remediation:** Add an owner-scoped project lookup for normal user flows and reserve unscoped lookup for explicitly privileged internal operations. Audit all call sites, including preview-session reads, and test that foreign project IDs cannot expose project files, logs, manifests, or preview metadata.

## Existing positive controls observed

- Project upsert rejects a conflicting owner unless the caller is explicitly marked admin, and its SQL conflict update includes an owner condition.
- Non-admin project listing includes `WHERE owner_user_id = $1`.
- Preview-session creation checks that the supplied owner matches the owning project.
- Memory RAG ingestion/retrieval requires an owner ID; keyword chunks are filtered by owner and the Qdrant search receives the owner scope.
- Authentication session persistence stores token hashes rather than raw bearer tokens. Refresh rotation now returns the consumed session's persisted user ID, username, and role within the transaction, and refuses to insert a replacement unless all three match; regression tests cover mismatched user, username, and role claims.
- Production can require durable persistence rather than silently treating in-memory storage as durable.

## Remediation progress

### Memory isolation — implementation committed; prior-head CI passed

The development branch partitions every in-memory memory tier by the currently authenticated Firebase UID. This includes working, session, project, long-term, fact, preference, negative-constraint, decision, experience, failure, success, procedural, environment, and keyword-index state. Scope selection occurs on every access, so switching authenticated identities selects a different set of maps. Unauthenticated local work receives a private per-engine scope rather than a shared `anonymous` scope.

The cloud-load path checks that the same Firebase UID is still active after its asynchronous Firestore read completes; if the identity changed while the request was in flight, the result is discarded rather than merged into the newly active user's memory.

Regression tests cover two authenticated identities and isolated unauthenticated local scopes. The root `npm test` script includes the core test directory. The updated PR head `7133a0c` passed the Node unit suite, TypeScript type-check, production build, S3 integration, Windows and Ubuntu hardware checks, CodeQL, dependency audit, and source inventory. The macOS job was still queued at the time of the next database changes.

### PostgreSQL tenant-scoped access — implementation committed; latest CI pending

The repository now provides `findByIdForOwner`, `listForOwner`, and `deleteForOwner` for private `memory_items` and `studio_records`. Durable queries put `owner_user_id` (and memory scope where applicable) directly in SQL before rows are returned. The previous unscoped `findById`, `query`, and `delete` methods now fail closed for these private tables. A separate `listAllForAdmin` method requires an explicit administrator authorization flag.

Private memory and studio inserts now reject missing or `anonymous` owners. Memory scope/owner defaults are removed from the schema bootstrap. Insert IDs use cryptographic UUIDs, and create operations no longer use `ON CONFLICT DO UPDATE` to overwrite existing rows. Generic `update()` is also blocked for private `memory_items` and `studio_records` in both durable and volatile modes until an owner-scoped update operation exists; a regression test verifies the in-memory row is unchanged after a rejected unscoped update.

Call sites were migrated: learning-memory retrieval and deletion use owner-scoped APIs; the studio-record API uses owner-scoped listing for normal users and the explicit admin method for administrators; specialist pipeline traces are not persisted unless a server-verified authenticated user ID is present in the canonical execution context.

Regression tests were added for owner predicates in SQL, scoped lists/deletes, explicit admin listing, rejected unscoped access, rejected anonymous inserts, and create-only UUID inserts. These tests and code changes are committed. The latest PR head `3b5eb51` passed the normal test suite, live PostgreSQL integration, TypeScript type-check, and production build. Existing anonymous rows are not automatically reassigned or deleted; they remain inaccessible through owner-scoped user APIs and require a separate reviewed migration policy.

### Transaction semantics — callback now receives the checked-out client; live PostgreSQL verification pending

The transaction callback now receives a `PostgresTransactionClient` whose `query` method is bound to the checked-out connection. Commit and rollback use that same connection. The in-memory fallback snapshots its tables and restores them if the callback fails. Transaction commit/rollback audit failures no longer misreport a committed transaction as rolled back. A repository-wide source audit found no current application call sites for `PostgresPlatform.transaction`; tests exercise same-client commit/rollback and in-memory rollback behavior.

A live PostgreSQL integration test has now been added. The CI verify job starts an ephemeral PostgreSQL 16 service and runs the integration suite separately from the normal unit suite, so ordinary tests continue using their in-memory fixtures. The suite exercises real SQL tenant predicates for memory/studio records and verifies transaction rollback and commit against PostgreSQL. **Verification status:** passed on PR head `3b5eb51`. The live PostgreSQL 16 tenant/transaction integration test, normal test suite, TypeScript type-check, production build, live S3 integration, Windows and Ubuntu hardware checks, CodeQL, dependency audit, and source inventory all completed successfully. The macOS hardware job remains queued and is not yet verified.

### Project lookup — request-facing paths now use owner-scoped APIs; preview-session review remains

The persistence service now exposes `getProjectByIdForOwner` with `project_id` and `owner_user_id` in the SQL predicate, plus `getProjectByIdForAdmin` which requires an explicit administrator authorization flag. The legacy unscoped `getProjectById` helper is now private to the persistence service; request-facing server and preview-runtime paths use the scoped APIs. Internal upsert, preview-session, file-update, and delete operations retain an internal lookup followed by explicit owner/admin checks before returning or mutating data. Regression tests cover cross-tenant cache isolation, SQL owner filtering, and admin gating. These passed in the latest CI run.

Preview-session metadata lookups now have explicit owner-scoped and admin-gated methods. Authenticated status/refresh/stop paths use owner/admin lookups with SQL owner predicates; the unauthenticated preview-serving path uses a separately named capability-ID lookup and verifies the signed capability with a timing-safe comparison before serving files. The preview project state update uses the project's verified owner, including when an administrator initiates the preview. In-memory regression tests cover tenant isolation and admin gating.

### Remaining open issues

- Audit-log IDs now use Node's cryptographic UUID v4 generator; a regression test verifies UUID format and uniqueness. Existing audit rows are not rewritten because their IDs remain valid primary keys. Legacy private rows with owner `anonymous` are intentionally not reassigned to any account; owner-scoped APIs cannot read them as a normal user. If historical recovery is required, export/review must be performed by an authorized administrator and explicitly claimed by the rightful owner, never by automatic migration.
- Live PostgreSQL integration now verifies memory/studio tenant predicates, preview-session owner predicates/admin gating, and transaction commit/rollback. A separate overlapping-transaction isolation test was added at PR head `01a6105`; its CI result is pending. The S3 integration job does not test PostgreSQL.
- Existing process-local memory isolation does not replace server-side authorization, Firestore security rules, or SQL tenant predicates.

## Remediation order

1. Keep memory identity isolation verified across authenticated identity switches and sign-out/sign-in transitions.
2. Complete the owner-scoped PostgreSQL access migration and verify it in CI plus real PostgreSQL integration tests.
3. Add live PostgreSQL coverage for preview-session owner predicates and concurrent transaction stress.
4. Define a safe disposition for pre-existing anonymous rows; do not silently assign them to a real user.

## Verification still required

- Run the full Node/TypeScript and Python CI after each code remediation.
- Add a real PostgreSQL integration job (e.g. ephemeral PostgreSQL service) for tenant isolation, conflict handling, transaction rollback, and concurrent writes. Fake-pool unit tests alone are not sufficient for transaction semantics.
- Test identity switching in one long-lived process, not only isolated instances.
- Test multi-process behavior and persistence restart/recovery.
- Do not describe these findings as fixed until the regression tests pass against the actual implementation.

## Change-control note

This review records risks and a safe remediation sequence. It does not change database semantics or existing user data. The development PR remains unmerged; production/main is not modified.

### Preview capability lifetime — bounded expiry and persisted revocation implemented; verification pending

Preview capability URLs now have a 24-hour lifetime. Capability HMACs are bound to the expiry generation rather than the mutable session-state timestamp: refresh issues a new expiry/token, while stop can advance the state revision without changing the revoked URL. Existing preview URLs issued by the earlier HMAC format must be reopened/refreshed after this update; the stored session data and expiry migration remain compatible. The persisted preview-session record stores `capability_expires_at` and `capability_revoked_at`; serving checks the token with a timing-safe comparison, rejects revoked/stopped sessions, and rejects missing, malformed, or elapsed expiry timestamps. Stopping a session records revocation. Creating or refreshing a session issues a new expiry and clears the prior revocation marker; the capability token is bound to that expiry generation, so refresh rotates the token while stop can advance the mutable session-state timestamp without changing the now-revoked URL.

PostgreSQL schema initialization adds the lifecycle columns to existing installations. Existing active rows receive an expiry of `updated_at + 24 hours`; existing stopped rows are migrated as revoked. Disk-backed legacy sessions receive the same expiry derivation when loaded, with stopped sessions treated as revoked. Consequently, old links are not granted a fresh 24-hour window by migration: if their original update time is older than 24 hours, they expire immediately after upgrade. Users can create/refresh a preview to obtain a new capability URL.

Regression tests cover expiry rejection, revoked/stopped rejection, disk restart persistence, secret rotation, and live PostgreSQL migration from the legacy table shape. The live PostgreSQL integration also covers overlapping transaction isolation. Exact latest CI verification remains pending. The runtime now uses compare-and-set lifecycle writes: PostgreSQL updates require the expected persisted timestamp in the SQL conflict predicate, and disk-backed transitions serialize with a per-project lock. Stop advances the state timestamp and persists revocation; stale refresh/serve writes fail rather than resurrecting the session. Regression coverage includes a stop racing an in-flight refresh and a live PostgreSQL stale-transition rejection. Dedicated multi-process disk concurrency is outside the disk-store model and remains a limitation; cross-process deployments should use PostgreSQL.
