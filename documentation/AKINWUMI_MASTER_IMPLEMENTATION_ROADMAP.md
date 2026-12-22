# Akinwumi Master Capability Completion Roadmap

Status: Planning baseline — no capability is certified by this document.
Repository: https://github.com/KingKenStudios/Akinwumi
Protected integration target: `main`
Planning branch: `planning/akinwumi-capability-completion`

## Mission and non-negotiable product rules

Akinwumi is the single central intelligence ("One AI. One Brain. Unlimited Applications") operating across AIOS and authorized products, apps, services and devices. AIOS is the operating environment; Akinwumi is the intelligence/product name.

1. Preserve working functionality. Do not replace or delete existing systems without a demonstrated reason, migration plan and regression coverage.
2. Offline, online and hybrid modes must be genuine. Offline mode must make no network requests for inference or core workflows. Cloud providers are optional enhancements, never mandatory dependencies.
3. No mandatory paid API, subscription, cloud database, hosting, model or storage service. Prefer open-source, local-first, self-hostable components. Clearly disclose optional costs.
4. Do not claim a feature works because a UI, type, registry entry, mock, simulator, plan generator or configured credential exists.
5. Every capability must report evidence-based states: REAL, PARTIAL, BLOCKED, UNAVAILABLE, SIMULATED, FAILED or UNKNOWN. Evidence must identify the test, environment, dependency, timestamp and artifact/result.
6. Support the user's fleet of laptops across low, mid and high hardware tiers. Use per-device detection and measured resource budgets; do not optimize only for the 16 GB laptop or assume one fixed model. Essential local/offline functions must remain available on lower-spec devices; larger models and heavy workloads are optional on stronger devices. Online/cloud services are optional and never mandatory for core operation.
7. Require explicit authorization for consequential actions. Safety-critical robotics, PLC, SCADA, electrical and industrial actions must fail closed, be read-only by default, and require validated interlocks, permissions, LOTO and explicit confirmation.
8. Protect user data, secrets and organization boundaries. Keep provider keys server-side; implement scoped memory, consent, export, deletion, backup and restore.
9. Maintain Female Akinwumi as the default voice and Male Akinwumi as a selectable alternative, subject to actual provider/model availability.
10. Integrations across Akin ID, ACloud, King Ken Studios, Keda, Akinwumi University/Group, KenPay, Aphone, Amac and Voom must use governed APIs, identity, permissions and tenant isolation. Do not assume an integration is live until tested.
11. Use separate feature branches and pull requests. Never push unreviewed implementation changes directly to `main`.
12. Support the user's multiple laptops across different hardware tiers. Detect actual available resources and adapt safely; do not require online inference, do not auto-download models in offline mode, and do not assume 16 GB RAM is the universal target.

## Definition of done for every capability

A capability is complete only when all applicable gates pass:

- Source implementation exists and is connected to the real application entry point.
- UI/API contracts, input validation, authorization and error handling are implemented.
- Automated unit, integration and regression tests pass.
- A real end-to-end test exercises the actual dependency and produces a verifiable artifact/result.
- Offline claims are tested with network access disabled and outbound calls blocked.
- Resource use, cancellation, retries, timeout, recovery and observability are measured.
- Security/privacy review and tenant-isolation tests pass.
- Documentation explains prerequisites, supported environments, limitations and recovery.
- Capability registry state is updated from test evidence, never manually promoted by assumption.
- CI passes; changes are reviewed in a pull request before merge.

## Ordered implementation stages

### Stage 0 — Baseline and change control
- Record main commit, repository layout, application entry points, package managers, CI workflows, current test/build status and open security/dependency work.
- Define a multi-laptop adaptive runtime: hardware profiles, memory admission, CPU/GPU backends, low-resource degradation and offline-only network boundaries.
- Identify primary source versus read-only reference snapshots; confirm canonical app root and server root.
- Create a capability inventory mapped to source files, routes, UI, dependencies, tests and runtime evidence.
- Establish branch/PR-only changes, backup/rollback procedure and regression baseline.
- No feature implementation until the baseline is reproducible.

Exit gate: inventory reviewed; baseline commands and current CI evidence recorded; no unexplained source tree or deployment target.

### Stage 1 — Capability truth, architecture and naming governance
- Make product naming consistently "Akinwumi" in user-facing surfaces; retain legacy identifiers only where compatibility requires them.
- Keep AIOS as the operating environment and Akinwumi as the central intelligence.
- Make the capability registry authoritative and evidence-backed, with explicit unknown/unavailable states.
- Map every requested capability to real entry points, dependencies, acceptance tests and blockers.
- Define shared API, identity, memory, tools, VFS, project and audit contracts.

Exit gate: every requirement has a unique ID, owner/module, status, dependency, acceptance test and evidence source.

### Stage 2 — Security and data integrity first
- Triage and remediate CodeQL, dependency audit, SSRF, XSS, injection, insecure randomness, password/token storage, rate limits, upload validation and authorization findings.
- Verify authentication, session expiry/revocation, role enforcement, admin routes and organization/tenant isolation.
- Protect secrets and remove unsafe example/default credentials from deployable paths.
- Validate file upload boundaries, URL fetch/redirect/DNS behavior, path traversal and content sanitization.
- Add backup, restore, audit logging, data export and deletion tests.
- Keep public production deployment blocked until critical security gates pass.

Exit gate: no unresolved critical/high production dependency findings; security tests and independent review pass; production secrets and database rules are verified.

### Stage 3 — Real execution and runtime foundation
- Replace any fake/simulated process, worker, preview, deployment or job success with real adapters or explicit UNAVAILABLE results.
- Implement process lifecycle, resource limits, cancellation, logs, artifact verification and cleanup.
- Separate browser sandbox execution, local OS execution and authorized remote workers.
- Authenticate workers and verify artifact hashes and ownership.
- Ensure no process ID, port, URL, job completion or output is fabricated.

Exit gate: real commands and application artifacts are produced and verified in each claimed supported runtime; unsupported runtimes fail honestly.

### Stage 4 — Sovereign offline/online/hybrid intelligence
- Implement explicit Offline, Online and Automatic modes.
- Discover local Ollama/GGUF/ONNX models and measure actual inference rather than using a default catalog as proof.
- Route by task, hardware, model capability and resource budget; do not send offline tasks to cloud.
- Implement safe provider failover, reconnection, resumable work and clear degraded states.
- Keep all cloud models optional and disclose their requirements/costs.
- Test with outbound network blocked and inspect network activity.

Exit gate: offline core chat and declared offline tools pass on a clean installation with network disabled; hybrid transitions preserve task/session state.

### Stage 5 — Memory, learning and user control
- Verify durable persistence across application restart and upgrades.
- Scope memories by user, organization, project and permission.
- Require consent and provide inspect, correct, export and delete workflows.
- Verify retrieval provenance, relevance, stale-memory handling and conflict resolution.
- Prevent cross-user or cross-organization retrieval.
- Test backup and restore; report memoryUpdated only after confirmed durable writes.

Exit gate: persistence and isolation tests pass, including restart, deletion, export, restore and offline operation where claimed.

### Stage 6 — Voice, language, vision and multimodal
- Verify audio ingestion, transcription, text-to-speech, playback cancellation and artifact validation.
- Preserve Female Akinwumi default and Male Akinwumi selectable voice where supported.
- Build an evidence-based language/dialect coverage inventory; do not claim all Nigerian languages from a small allowlist.
- Integrate replaceable local speech models/voice packs; cloud speech remains optional.
- Verify image understanding, OCR, camera permissions, video frames, documents and multimodal session continuity.
- Test real inputs/outputs and native-speaker pronunciation for each claimed dialect.

Exit gate: each modality/language has real integration evidence, supported-device matrix and truthful availability state.

### Stage 7 — Coding, websites, applications and software operations
- Verify project generation into the shared VFS, editing, debugging, test execution and artifact preview.
- Connect real local/remote runtimes and deployment targets with explicit authorization.
- Add repository operations, backups, rollback, secrets handling and deployment health checks.
- Test full create → build → test → preview → deploy → verify lifecycle.
- Never claim deployment from generated configuration alone.

Exit gate: at least one complete real application lifecycle is reproducible, with logs, artifacts, rollback and security tests.

### Stage 8 — Creative production
- Validate real image generation/editing, audio/music generation, video rendering, 3D generation and media processing.
- Keep provider registry truthful; distinguish local vector/SVG generation from model-based raster generation.
- Validate outputs by decoding media, checking dimensions/duration/codecs and producing downloadable artifacts.
- Implement job queues, progress, cancellation, retries, storage and cleanup.
- Keep cloud/GPU requirements optional and disclose hardware needs.

Exit gate: each claimed creative workflow produces a valid artifact end-to-end; unavailable providers never return false success.

### Stage 9 — Engineering, science and safety-critical domains
- Verify electrical/electronics, solar, mechanical, vehicle/EV, aerospace-preliminary, architecture/CAD, mechatronics and robotics calculations.
- Add formula references, units, input bounds, uncertainty, validation datasets and engineering disclaimers.
- Validate CAD exports by opening them in compatible tools.
- Keep PLC/SCADA/robotics interfaces read-only by default; implement simulation/bench separation and hardware interlocks before any actuation.
- Require qualified human sign-off for professional or safety-critical decisions.

Exit gate: calculations pass independently checked reference cases; hardware integration passes bench-only safety tests; no uncontrolled live actuation.

### Stage 10 — Business, research, productivity and ecosystem integrations
- Verify research/search, document analysis, data analysis, project/business agents and report generation.
- Implement calendar, reminders, notifications and task scheduling with permissions and delivery receipts.
- Integrate Akin ID, ACloud, King Ken Studios, Keda, Akinwumi University/Group, KenPay, Aphone, Amac and Voom only through documented authenticated APIs.
- Enforce tenant boundaries, audit logs, revocation and graceful unavailable states.
- Treat finance, health and identity workflows as sensitive and require least-privilege access.

Exit gate: each integration has an owner, API contract, authorization tests, live sandbox evidence and recovery behavior.

### Stage 11 — Device, virtual-phone and authorized automation
- Define the supported device types and threat model before implementation.
- Build a small isolated proof of concept for virtual Android devices/emulators, lifecycle management, app installation, snapshots, quotas and per-device observability.
- Implement safe remote control with explicit account/device authorization and audit trails.
- Scale gradually using measured CPU, RAM, storage, network, GPU and cost data; do not promise arbitrary device counts.
- Social integrations must use official/authorized APIs and platform-compliant workflows. Do not implement fake engagement, spam, credential harvesting or coordinated inauthentic behavior.

Exit gate: isolated proof of concept passes security, resource, cancellation and recovery tests before any scale-out.

### Stage 12 — Production certification and continuous verification
- Run full CI, security, dependency, integration, offline, performance, accessibility and recovery suites.
- Verify clean install, upgrade, migration, backup, restore and rollback.
- Publish a capability dashboard showing REAL/PARTIAL/BLOCKED/UNAVAILABLE/FAILED/UNKNOWN with evidence and last verification time.
- Perform staged release, monitoring, incident response and post-release regression checks.
- Certify only the exact platform/model/device combinations that passed.

Exit gate: release checklist signed off; no critical/high blockers; documented rollback and verified production monitoring.

## Cross-cutting capability domains to inventory

- Reasoning, planning, research, multilingual text and personal assistance.
- Persistent memory, learning, user control and privacy.
- Voice, speech, language/dialect, vision, OCR, documents, images and video.
- Coding, debugging, reverse engineering, websites, apps, APIs, databases, testing and deployment.
- Image, graphics, music, audio, video, 3D and creative production.
- Electrical/electronics, mechanical, solar, vehicle/EV, aerospace-preliminary, CAD, construction and architecture.
- Mechatronics, robotics, PLC, SCADA, industrial automation and telecommunications.
- Cybersecurity, fraud analysis, identity, access control and audit.
- Science, mathematics, education, data analysis, business and project management.
- Calendar, reminders, notifications, files, browser/computer tools and authorized automation.
- AIOS, device/virtual-phone orchestration and governed ecosystem integrations.

## Current known blockers to re-verify before implementation

These were observed in repository documentation/issues during the initial audit and must be rechecked against current main before acting:
- Security review states authentication/authorization, SSRF, upload, persistence and offline acceptance tests were not fully evidenced.
- Dependency audit issue reports prior critical/high production dependency findings and a proposed fail-closed threshold.
- CodeQL issue records a historical set of findings and parser/triage work.
- Nigerian dialect speech issue documents missing bundled local dialect model/service and missing real audio/native-speaker tests.
- Runtime bridge issue documents unavailable local/remote execution adapters and warns against fabricated process success.
- Memory issue documents the need to prove confirmed private writes and durable persistence.
- Vision/video/3D/robotics issue documents remaining end-to-end and hardware validation needs.

## Work log

| Stage | Status | Evidence / PR |
|---|---|---|
| 0 — Baseline and change control | IN PROGRESS | Planning branch created; full reproducible baseline still required |
| 1 — Capability truth and governance | NOT STARTED | |
| 2 — Security and data integrity | NOT STARTED | |
| 3 — Real execution foundation | NOT STARTED | |
| 4 — Offline/online/hybrid intelligence | NOT STARTED | |
| 5 — Memory and learning | NOT STARTED | |
| 6 — Voice and multimodal | NOT STARTED | |
| 7 — Coding and app lifecycle | NOT STARTED | |
| 8 — Creative production | NOT STARTED | |
| 9 — Engineering and safety | NOT STARTED | |
| 10 — Productivity and ecosystem | NOT STARTED | |
| 11 — Devices and authorized automation | NOT STARTED | |
| 12 — Production certification | NOT STARTED | |

## Immediate next actions

1. Recheck current main commit and open PRs/issues; do not rely on historical issue descriptions as current state.
2. Reproduce frontend install, type-check, test and production build; reproduce nested server checks.
3. Capture exact CI run IDs and test counts, and inspect failed/skipped tests.
4. Inventory source entry points and map all requirements to concrete files/routes/tests.
5. Publish the Stage 0 baseline report before changing application code.

No implementation capability is certified by this roadmap. Every status must be updated only after the corresponding acceptance evidence exists.
