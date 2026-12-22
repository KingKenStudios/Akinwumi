# Akinwumi Stage 0 Baseline — 22 December 2026

Status: **IN PROGRESS**. This is a repository inspection record, not a feature certification.
Repository: https://github.com/KingKenStudios/Akinwumi
Baseline branch: `main`
Baseline commit: `515304e0c822ce3a79efbbad3780c911040b52c4`
Planning branch: `planning/stage-0-baseline`
Primary CI run: https://github.com/KingKenStudios/Akinwumi/actions/runs/51134346694
CodeQL run: https://github.com/KingKenStudios/Akinwumi/actions/runs/51134346715
Source inventory run: https://github.com/KingKenStudios/Akinwumi/actions/runs/51134346698

## 1. Repository inventory

- Default branch: `main`; repository is public and writable by the connected account.
- Recursive Git tree at baseline: 1,299 entries; GitHub reported the tree was not truncated.
- Root workspace: npm, Node.js ESM; `package.json` requires Node >=20 and CI uses Node 22.
- Root scripts: Vite frontend, Express/TypeScript server bundle, TypeScript type-check and Node test runner through `tsx`.
- Main application source directory in the tree: `primary-anny/Anny/`.
- Reference archive: `reference-anny/`; root `src/` also exists.
- Test-file inventory: 42 files matching `.test.ts/.test.tsx/.test.js/.test.jsx` across the repository. This is a file count, not a count of executed tests.
- CI test command on main runs the root `npm test` script, which currently globs service, vision and creative test directories. Other test files and Python suites are not automatically proven by this one command.

## 2. Verified CI evidence on baseline main

For commit `515304e0c822ce3a79efbbad3780c911040b52c4`:

- Primary application CI run `51134346694`: passed.
  - Clean `npm ci`: passed.
  - Node test suite: 178 tests, 177 passed, 0 failed, 1 skipped.
  - TypeScript type-check: passed.
  - Production frontend + server build: passed.
  - Separate SeaweedFS S3-compatible storage integration job: passed.
- CodeQL run `51134346715`: passed.
- Source inventory run `51134346698`: passed.
- Build emitted Vite warnings about ineffective dynamic imports. They did not fail the build, but should be reviewed when optimizing load boundaries.

These checks are evidence for the tested commit and CI environment only. They do not prove offline inference, cross-OS installation, laptop performance, local model availability, voice quality, device control, or every listed capability.

## 3. Open pull requests and issues at inspection

Open pull requests observed:
- #52 — grouped patch/minor dependency updates. CI and dependency-audit runs failed before application tests could run because clean npm installation hit an ERESOLVE peer-dependency conflict involving `three@0.187.0` and `@google/model-viewer@4.4.0` requiring the Three.js 0.183 peer range. Do not force-install or merge without resolving the compatibility and lockfile correctly.
- #51 — fail-closed production dependency audit threshold. Still open; audit workflow needs to preserve and evaluate the report reliably, including when install fails.
- #46 — runtime validation for upload collection shape. Still open; high-risk type-confusion remediation must be reviewed and its checks rerun on current main.
- #48 — explicit Ollama embedding model tag support. Still open.
- #43 — CodeQL parser correction for reference governance source. Still open.
- #42 — vision, multimodal generation and task orchestration. Still open.
- #39 — memory retrieval scoping and confirmed learning writes. Still open.
- #37 — runtime bridge no longer fabricates process execution. Still open.
- Other open dependency PRs observed: #2, #3, #4 and #5. Each requires compatibility and CI review before merge.

Open issues observed:
- #47 — security triage issue records 65 historical CodeQL findings on an earlier commit, including SSRF, credential storage, insecure randomness, XSS, password hashing and rate-limiting concerns. The historical count must not be represented as a current finding count; re-run current analysis and inspect SARIF.
- #44 — Nigerian dialect speech is not yet complete native offline speech. It documents five language codes/16 dialect hints, an external Wazobia-compatible service dependency for dialect-aware speech, no bundled local dialect model and no native-speaker audio evaluation.

## 4. Architecture and source-of-truth inconsistencies

- Root `package.json` scripts point to `primary-anny/Anny/server.ts`.
- Root README describes the primary server under `primary-anny/Akinwumi/server.ts`, which does not match the inspected tree.
- Root README describes the app as AKINWUMI, while internal source folders, workflow names, script paths and environment names still contain ANNY. Preserve legacy paths/identifiers until a safe migration is planned; make user-facing identity consistent separately.
- Root package and nested `primary-anny/Anny/package.json` both declare broad overlapping dependency sets. The project needs one documented dependency authority and a reproducible install strategy.
- The repository includes Python hardware detection and local Ollama management code, but their existence is not proof of a supported, tested cross-platform offline runtime.

## 5. Multi-laptop hardware findings — high-priority follow-up

Existing code:
- `primary-anny/Anny/detect_hardware.py` detects RAM, CPU, limited GPU details and disk, then assigns fixed tiers.
- `primary-anny/Anny/detect_device.py` detects OS, CPU, RAM, GPUs, storage and attempts an internet check.
- `primary-anny/Anny/ollama_manager.py` manages a local Ollama endpoint and attempts to pull a missing model.

Observed risks requiring tests/fixes:
1. The hardware tier classifier uses coarse RAM/CPU rules and can classify a 16 GB laptop with integrated graphics as HIGH, selecting large models without checking actual available RAM, shared GPU memory, model quantization, context size or measured inference performance.
2. A 4 GB-or-less tier can select `phi4`; the repository has not demonstrated that this model fits or runs acceptably in that memory budget.
3. GPU detection is uneven across operating systems/vendors. The current hardware profiler primarily uses `nvidia-smi`, Linux `lspci`, and Apple system profiler; Windows AMD/Intel and several driver paths need explicit coverage.
4. `detect_device.py` attempts a connection to `8.8.8.8:53` as part of environment detection. OFFLINE_ONLY must not make an external connectivity probe; internet detection must be disabled or injected/isolated in strict offline mode.
5. `OllamaManager.run_prompt()` attempts to pull a missing model. That is an online action and must never happen in OFFLINE_ONLY or without explicit user approval and an available network.
6. No verified cross-platform hardware matrix or automated resource-budget tests were found in this baseline inspection.
7. Model selection must be based on available memory and benchmarked model requirements, not total installed RAM alone. Leave headroom for the OS, application, browser, model context/KV cache and other processes.
8. A lower-spec laptop must still launch the app and use supported essential local functions; unsupported heavy capabilities must degrade clearly rather than crash, silently call cloud, or claim success.
9. The TypeScript application has a meaningful OFFLINE_ONLY policy boundary in `ModelRouter`, provider-attempt resolution and the chat route: cloud providers are blocked and local Ollama models must already be installed. This is a positive foundation, but network-blocked end-to-end tests are still required.
10. The TypeScript `ModelRouter.detectHardwareTier()` currently relies mainly on browser `navigator.hardwareConcurrency` and an environment override; on the server it defaults to MID. It does not itself measure available RAM, VRAM, model working-set requirements or thermal/power constraints. The chat route accepts a `hardwareTier` request value, so a trusted server-side resource profile still needs to be established.
11. The separate Python orchestrator path is not currently safe to certify as offline-first: `main.py` calls `UniversalInstaller.install_all()` during bootstrap; the installer may install Ollama via winget/curl/Homebrew, install Python packages via pip, and pull model weights. These actions are network-dependent and can occur without an explicit per-action consent gate.
12. The Python `AIRouter.route_request()` currently returns the literal `[NEURAL_PROCESSING_MOCKED]` as successful inference. That path must be marked SIMULATED/UNAVAILABLE until it calls a real inference adapter and passes an end-to-end test.
13. The hardware-aware Python detector/router path and the Node/TypeScript app have not yet been proven to share one active runtime contract. Treat them as separate subsystems until entry points and integration are verified.

## 6. Immediate Stage 0 actions

- Trace whether the Python orchestrator is a supported product entry point or a legacy/optional subsystem. If retained, make bootstrap non-destructive and consent-driven; never auto-install packages, runtimes or models in OFFLINE_ONLY.
- Replace the Python router's mocked success response with a real adapter or an explicit unavailable result before advertising it as inference.

- Establish a canonical app root, server root and package-manager authority.
- Reconcile README paths with the actual tree and root scripts.
- Reproduce the clean install/test/typecheck/build commands and record exact CI output.
- Inspect current dependency/security PRs and SARIF; do not merge blindly.
- Map hardware detection, model selection, offline mode and auto-pull paths to source/tests.
- Add a cross-laptop acceptance matrix and resource-aware runtime specification before changing model defaults.
- Preserve main; implement fixes only on feature branches and submit PRs with CI evidence.

## 7. Change control

No application source files were changed by this baseline report. The planning branch contains documentation only. Main remains unchanged by this planning action. Each implementation change must be small, test-backed, reversible and reviewed before merge.
