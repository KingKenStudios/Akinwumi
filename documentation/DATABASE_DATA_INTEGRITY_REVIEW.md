# Akinwumi Database and Data-Integrity Review

Review target: `feat/adaptive-multilaptop-runtime`  
Code review head: `3b254eda378e1a91f74747b0d3c1f06663ffe741`  
Date: 2026-12-23  
Status: **Core security and integrity remediations described below are implemented on the development branch. The CI run for the code head passed unit tests, live PostgreSQL tenant/transaction integration, TypeScript type-check, production build, live S3 integration, CodeQL, dependency audit, source inventory, and Ubuntu/Windows adaptive hardware tests. The macOS hardware job for the prior code head remains queued and is not verified. Additional dense-RAG tenant filtering and in-flight memory-scope binding were added after the earlier review; fresh CI for the latest code head is queued. This is not a production security sign-off.**

## Scope and limits

This is a source and regression-test review of memory isolation, dense-RAG tenant filtering, PostgreSQL tenant boundaries, transaction binding, project and preview persistence, preview capabilities, refresh-session identity binding, and local audit-log access. CI includes live PostgreSQL and S3-compatible integration tests. This is not a production penetration test, formal threat model, or independent audit of deployment configuration, Firebase/Firestore rules, Qdrant policy, or operating-system firewall behavior.

## Remediation status

### 1. Process-local memory isolation — implemented; regression tests pass

All in-memory memory tiers and the keyword BM25 index are held in per-identity scopes rather than shared singleton collections. The scope set includes working, session, project, long-term, facts, preferences, negative constraints, decisions, experiences, failures, successes, procedures, environment, and keyword-index state.

Authenticated scope selection is based on the Firebase authenticated UID. Unauthenticated local work receives a private per-engine local scope, not a shared anonymous scope. The cloud-load path captures the active UID and discards the result if the authenticated identity changes while the asynchronous read is in flight.

Regression tests cover switching between two authenticated users, isolated unauthenticated per-engine scopes, and an account switch while knowledge ingestion is suspended at an asynchronous vector write. Ingestion and retrieval now capture the initiating tenant's keyword-index map before awaiting external work, preventing a later identity switch from redirecting writes or reads into another tenant's active scope. The tests are included in the root test script.

**Limitations:** scopes are retained in the engine's in-memory map for the engine lifetime; explicit scope eviction/sign-out wiping is not implemented. Avoid destructive cleanup of cached/unsaved state until concurrent operations and persistence semantics are handled. This in-memory isolation does not replace server-side authorization, Firestore security rules, or SQL tenant predicates. The constructor-injected UID resolver is a test seam; cloud reads/writes still use the real Firebase auth context.

### 2. Private PostgreSQL records — owner-scoped SQL access implemented; generic update fails closed

Private `memory_items` and `studio_records` reads, lists, and deletes use owner-scoped repository methods with `owner_user_id` predicates in SQL. Generic unscoped methods fail closed for these private tables. Cross-tenant administrative listing is separate and requires an explicit admin authorization flag.

Private memory/studio inserts reject missing or anonymous owners. IDs use cryptographic UUIDs; create operations do not overwrite existing rows through conflict-update behavior. Generic `update(tableName, id, updates)` rejects private memory/studio tables in both durable PostgreSQL and volatile in-memory modes until a properly owner-scoped update API exists. A regression test verifies the rejected volatile update leaves the original row unchanged.

Legacy private records with owner `anonymous` are not automatically assigned to an account. Normal owner-scoped user APIs cannot read them. Any recovery must be explicitly authorized, reviewed, and claimed by the rightful owner.

### 3. PostgreSQL transaction semantics — transaction client bound and live-tested

`PostgresPlatform.transaction(callback)` supplies the checked-out transaction client to the callback. Repository operations in that callback can use the same checked-out connection; commit and rollback use that connection as well. The in-memory fallback restores its snapshot after callback failure. Transaction commit/rollback audit failures are handled so a successful database commit is not falsely represented as rolled back.

CI runs a PostgreSQL 16 integration suite. It covers real tenant predicates, rollback and commit behavior, and overlapping transactions on distinct backend connections, including visibility of uncommitted rows.

### 4. Project and preview-session ownership — scoped access and SQL delete predicate implemented

Request-facing project reads use `getProjectByIdForOwner`, which filters by project ID and owner in SQL, or `getProjectByIdForAdmin`, which requires an explicit admin gate. The legacy unscoped project lookup is private to the persistence service. Internal operations perform explicit owner/admin checks before returning or mutating project data.

Preview-session metadata has owner-scoped and admin-gated lookup methods. Authenticated status/refresh/stop paths use these scoped methods. Unauthenticated preview serving resolves by capability ID and must validate the signed capability before serving content. Preview-state writes use the verified project's owner, including admin-initiated preview operations.

Project deletion now repeats the ownership condition in the final SQL statement for normal users:
- normal user: `DELETE ... WHERE project_id = $1 AND owner_user_id = $2`
- admin: explicit admin path, without a user-owner predicate

If the owner predicate matches no row, deletion returns false and reloads the authoritative project record from PostgreSQL to refresh the local cache. This prevents a stale cached record from retaining the former owner's identity after an ownership change. The local tombstone is created only after a successful durable delete. If the database delete succeeds but disk persistence then fails, the database remains authoritative and the stale cache is not restored.

Regression coverage includes owner-filtered reads, admin gating, SQL-level delete ownership rechecks, cache refresh after a rejected stale-owner delete, and live PostgreSQL simulation of an ownership change immediately before DELETE.

### 5. Preview capability expiry, revocation, and lifecycle races — implemented; regression tests pass

Preview capability URLs have a 24-hour lifetime. The persisted session stores `capability_expires_at` and `capability_revoked_at`. Serving validates the capability using a timing-safe comparison and rejects stopped/revoked sessions and missing, malformed, or expired timestamps.

Refresh issues a new expiry generation and capability token. Stop persists revocation. Capability HMAC identity is bound to the expiry generation rather than the mutable session-state timestamp, allowing a stopped link to resolve as revoked/stopped rather than merely failing because the session timestamp changed. Secret rotation invalidates previous links.

PostgreSQL migration adds lifecycle columns to existing installations. Existing active rows receive expiry derived from `updated_at + 24 hours`; stopped rows are migrated as revoked. Disk-backed legacy sessions receive the same expiry derivation. Migration does not grant old links a fresh lifetime: links already older than 24 hours expire after upgrade and must be refreshed.

Lifecycle transitions use compare-and-set protection. PostgreSQL writes require the expected persisted timestamp; disk-backed transitions serialize with a per-project lock. A stale refresh or serve cannot overwrite a concurrent stop and resurrect a preview. Stop retries on CAS conflicts. Live PostgreSQL tests cover stale transition rejection; unit tests cover disk CAS, stop racing an in-flight refresh, expiry, revocation, restart persistence, and secret rotation.

**Limitations:** disk-store locking is single-process only. Cross-process deployments should use PostgreSQL. Existing preview URLs issued by the earlier HMAC format must be reopened/refreshed after the token-identity change.

### 6. Refresh-session identity binding — implemented; live PostgreSQL test added

Refresh rotation reads the consumed session's persisted `user_id`, `username`, and `role` inside the transaction. It rejects and rolls back a replacement refresh session if any of those identity fields differ. Mock and live PostgreSQL tests cover mismatched identity rejection, preservation of the old credential after rollback, and successful same-identity rotation.

### 7. Local watchdog audit-log tenant isolation — implemented; regression test added

The watchdog status route now calls `getRecentLocalLogsForUser(req.authUser!.uid, 25)`, deriving the owner from authenticated middleware rather than client input. The user-scoped getter validates the owner and filters local audit entries to that user. Tests cover tenant A seeing only A's events and rejection of blank or control-character owner values.

The unscoped `getRecentLocalLogs(limit)` getter is now private to `AuditService`; authenticated callers use `getRecentLocalLogsForUser(userId, limit)`, which validates the owner and filters the shared buffer before returning entries. The watchdog status route uses the authenticated request UID. Continue auditing any other direct audit-buffer access paths.

### 8. Audit identifiers — cryptographic UUIDs implemented

New audit log IDs use Node's cryptographic UUID v4 generator rather than `Math.random()`. Regression coverage verifies UUID format and uniqueness. Existing audit IDs are not rewritten because they remain valid primary keys.

### 9. Dense RAG tenant boundary — defense-in-depth filter added

The Qdrant search path requires an authenticated owner for `knowledge_base` and `conversation_memory`, applies `metadata.ownerUserId` as a remote Qdrant filter, and applies the same owner predicate to local vector-store results. The hybrid RAG pipeline independently filters returned dense results by the authenticated owner before reciprocal-rank fusion. Results with missing, malformed, or different owner metadata are discarded, even if a remote vector service returns them unexpectedly. The write boundary now also rejects private-collection writes without a valid owner; conversation-memory writes additionally require a valid session ID. Owner and session identifiers are normalized before persistence and deterministic point-ID derivation. Regression tests cover mixed-tenant results, unowned legacy results, invalid owner values, missing write scopes, malformed identifiers, and normalization.

**Limitations:** this application-level check does not authenticate clients to Qdrant, secure the Qdrant endpoint, or replace payload-index/service-level controls. All vector writers and deployment configuration still require independent review.

## CI verification for prior code head `33aac0c`

The latest observed workflow results for the code head are:

| Check | Result |
|---|---|
| Unit, vision, creative, auth, storage, and upload policy tests | Passed |
| Live PostgreSQL tenant and transaction integration | Passed |
| TypeScript type-check | Passed |
| Production frontend and server build | Passed |
| Live S3-compatible SeaweedFS integration | Passed |
| Adaptive hardware tests — Ubuntu | Passed |
| Adaptive hardware tests — Windows | Passed |
| CodeQL | Passed |
| Dependency security audit | Passed |
| Source inventory | Passed |
| Adaptive hardware tests — macOS | Queued; not verified |

These passed results apply to the earlier code head `33aac0c`; they do not yet verify the dense-RAG defense-in-depth change. Fresh workflow runs were triggered for the dense-RAG code head and the subsequent in-flight scope-binding code head; the latest run for `3b254eda378e1a91f74747b0d3c1f06663ffe741` must be checked. Their results must be checked before treating this new change as verified.

## Remaining review items

1. Implement carefully designed memory-scope eviction/sign-out cleanup without discarding unsaved writes or racing in-flight operations.
2. Audit any other direct local audit-buffer access paths and verify all audit APIs preserve authenticated owner scoping.
3. Review all vector-store write paths, Qdrant payload indexes, endpoint authentication, network exposure, and deployment authorization independently; the new dense-result post-filter is defense-in-depth, not a substitute for service-level access controls.
4. Add multi-process tests for persistence/recovery where disk-backed stores are supported, or require PostgreSQL for multi-process operation.
5. Define an explicit, administrator-reviewed recovery process for legacy anonymous private records; do not auto-assign them.
6. Verify Firebase/Firestore security rules, database credentials/roles, production network boundaries, secrets management, backups, and deployment configuration separately.
7. Complete the queued macOS hardware CI job and all fresh checks for code head `3b254eda378e1a91f74747b0d3c1f06663ffe741`.

## Change-control note

All changes described here are on the development branch and proposed in PR #54. The PR remains draft and unmerged. `main` has not been modified. No merge or production deployment is authorized by this review.
