# Akinwumi Multi-Laptop and Adaptive Runtime Requirements

Status: **REQUIRED DESIGN BASELINE — NOT YET IMPLEMENTED OR CERTIFIED**

Akinwumi must support the user's fleet of laptops with different hardware capabilities. It must not be designed only for one 16 GB laptop, and it must not require online inference or a cloud account to perform its core offline functions.

## Product rules

1. **Local-first and offline-capable:** the application shell, local data, settings, supported local inference and essential workflows must work without internet after the required installers/model packs have been obtained.
2. **Cloud is optional:** online providers may add capability when available and explicitly enabled, but must never be the silent fallback for OFFLINE_ONLY.
3. **One product, adaptive capability:** detect each laptop and select safe model/runtime configurations for that device. Do not hard-code one model or one RAM tier as universally suitable.
4. **Graceful degradation:** if a laptop cannot run a large model, it must still launch and offer lighter supported workflows. Show an honest unavailable/partial state for unsupported workloads.
5. **No surprise downloads:** do not download models, binaries or packages during a prompt in offline mode. Model downloads require network availability, disk checks and user consent.
6. **No false claims:** a device profile or model name is not evidence of successful inference. Benchmark the actual model on the actual device.
7. **Portable user data:** user-controlled memory, projects and settings must be backed up/exportable and transferable between the user's devices, with encryption and access controls.
8. **Respect the operating system:** support targets must be explicitly tested by OS, CPU architecture, GPU vendor/driver and runtime; do not claim universal laptop support based on one CI Linux runner.

## Adaptive device profile

At startup and when the device changes materially, collect:
- OS/version, CPU architecture and supported instruction sets.
- CPU model, physical/logical cores, current load and thermal/power state where available.
- Installed and currently available system RAM.
- GPU vendor/model, dedicated VRAM, shared memory and available accelerator backend.
- Free disk space, filesystem permissions and model-cache location.
- Battery/AC state where supported.
- Installed local runtimes, model files, quantization, context limits and model license/availability.
- Network state only through a policy-aware connectivity service. Strict OFFLINE_ONLY must not make external connectivity probes.

The profile must distinguish **detected**, **available now**, **tested**, and **supported**. Detection failures must not crash startup.

## Initial resource profiles (heuristics only; benchmark before assigning)

| Profile | Typical hardware starting point | Expected local experience |
|---|---|---|
| Essential | 4 GB RAM or less, older CPU, no usable accelerator | App shell, local files/settings, lightweight deterministic tools; very small CPU model only if measured to fit. No promise of full LLM/vision/video. |
| Light | 4–8 GB RAM, CPU or integrated GPU | Small quantized text model when memory permits, basic local utilities, lightweight voice input/output only when installed and tested. |
| Balanced | 8–16 GB RAM, modern CPU/integrated GPU | Small-to-medium quantized local text model, embeddings/RAG, basic vision/voice subject to memory and hardware tests. |
| Performance | 16–32 GB RAM and/or supported GPU | Larger quantized models and more capable vision/audio workloads when measured VRAM/RAM and thermal headroom allow. |
| Workstation | 32 GB+ RAM and/or high-memory accelerator | Large local models, parallel agents and heavier creative workloads subject to actual VRAM, storage and benchmark limits. |

These ranges are not promises and are not a substitute for model-specific measurements. A device with 16 GB RAM must not automatically be assigned a large model. Available memory, not just installed memory, controls admission.

## Runtime admission and scheduling

- Maintain a configurable safety reserve for the OS and other running applications.
- Before loading a model, estimate weights + KV cache/context + runtime overhead + concurrent workload memory.
- Reject or downshift a model if the estimated working set exceeds the available budget.
- Support CPU-only inference as a real fallback where the model is small enough; never require CUDA.
- Detect supported acceleration backends without assuming NVIDIA hardware.
- Limit concurrency, batch sizes, context windows, image/video resolution and background jobs on low-resource devices.
- Provide a user-visible performance mode: Battery Saver / Balanced / Performance, while automatic mode remains the default.
- Monitor memory pressure and thermal state; cancel or unload background models safely when resources are constrained.
- Keep model packs modular and optional. Do not bundle every large model into the base installer.
- Allow users to choose which models to download and where to store them.

## Offline and hybrid behavior

- OFFLINE_ONLY is a hard policy boundary: no cloud inference, DNS/internet probes, remote telemetry, model pulls, remote embeddings, or hidden network fallbacks.
- HYBRID may use local inference first and optional online services only when the user has enabled them and policy allows it.
- ONLINE mode may use configured providers but must retain local fallbacks where available.
- Connectivity changes must not lose conversations, queued tasks or user files. Reconnection must resume safely and idempotently.
- Model absence in offline mode returns a clear install-required/unavailable message, never an automatic network pull.
- Test offline mode with outbound network access blocked at the OS/container boundary, not merely by setting a UI toggle.

## Required validation matrix

Every release must test at least:
- Low-memory CPU-only Windows laptop.
- Low-memory CPU-only Linux laptop.
- Mid-range 8–16 GB integrated-GPU laptop.
- 16 GB laptop with a discrete GPU (if supported).
- 32 GB+ workstation with supported accelerator.
- Apple Silicon device if Apple support is claimed.
- x86_64 and ARM64 separately if both are claimed.

For each test device record exact CPU, RAM available, GPU/VRAM, OS, driver/runtime, model+quantization, context size, peak RAM/VRAM, tokens/sec or task latency, temperature/power behavior, and pass/fail. A capability is supported only for the configurations actually tested.

## Acceptance gates

- App launches and essential local functions work with internet disconnected on every claimed supported OS tier.
- Strict offline tests show zero outbound requests during startup, chat, retrieval and model-unavailable paths.
- Hardware detection is robust when optional tools such as `nvidia-smi`, `lspci`, or GPU libraries are missing.
- Model admission prevents out-of-memory conditions under defined test loads.
- A low-spec laptop does not download or attempt to load an oversized model automatically.
- Higher-spec laptops can opt into larger local models without forcing those models on lower-spec devices.
- User data export/import between two different laptops is tested.
- Documentation lists known unsupported features and minimum requirements honestly.

## Immediate code areas to audit

- `primary-anny/Anny/detect_hardware.py`
- `primary-anny/Anny/detect_device.py`
- `primary-anny/Anny/ollama_manager.py`
- Any TypeScript model router, provider fallback, model download, resource monitor and offline-mode policy.
- Installer/setup scripts for Windows, macOS and Linux.
- CI workflows and tests that currently run only on Ubuntu/Node 22.

No claim of multi-laptop compatibility is certified until this matrix is implemented and exercised on representative physical devices.
