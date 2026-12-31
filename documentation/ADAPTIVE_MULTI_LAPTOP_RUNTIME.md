# Adaptive multi-laptop runtime

## Purpose

Akinwumi must run on a range of Windows, macOS and Linux laptops. It must not assume that every device has 16 GB RAM, a dedicated GPU, CUDA, or a permanent internet connection.

The first implementation is the local-first hardware profile in `primary-anny/Anny/core/adaptive_runtime.py`. The legacy system detector and core hardware facade now consume this profile.

## Execution mode

Akinwumi now defaults to `OFFLINE_ONLY`. Unknown or legacy execution-mode values also resolve to `OFFLINE_ONLY`. In this mode, provider discovery and health checks only inspect the local Ollama endpoint; cloud providers are not contacted and prompts are not sent to cloud inference providers. A recognized online mode requires an explicit operator setting. The sample `.env.example` uses `ANNY_EXECUTION_MODE=OFFLINE_ONLY`.

## Runtime rules

- Use total RAM and currently available RAM. Reserve memory for the operating system and other applications before recommending a model.
- Detect CPU and storage constraints; cap concurrent work on low-memory/low-core systems.
- Treat unknown GPU/VRAM/backend information as unavailable. Do not infer dedicated VRAM from integrated graphics or shared system memory.
- Recommend a model only when the estimated working set fits the current safe memory budget.
- A recommendation is not proof of support. Verify the exact model tag is installed and run a real inference before reporting local inference as ready.
- Do not download models, install drivers, or start cloud inference automatically.
- Offline mode must be enforced at the application/network boundary. A profile field alone is not a network-isolation control.
- Defer expensive vision, speech and creative workloads when the current device does not have enough resource headroom.

## Resource tiers

Tiers are derived from usable RAM budget after a reserve, not from total RAM alone:

| Tier | Approximate usable RAM budget | Intended behavior |
|---|---:|---|
| LEGACY | under 4 GB total RAM or fewer than 2 logical CPU cores | UI, files and diagnostics; no local LLM claim |
| MINIMAL | under 2 GB | No model is recommended unless a model's measured working set fits |
| LOW | 2–4 GB | Small local model, one foreground task |
| MEDIUM | 4–8 GB | Small/balanced local model and selected on-demand features |
| HIGH | 8–16 GB | Larger local models and limited parallel workloads |
| ULTRA | 16 GB or more | Workstation-class local models, subject to CPU, GPU and disk checks |

These are starting estimates, not guaranteed performance classes. The model catalog includes approximate quantized working-set estimates; actual memory depends on quantization, context length, runtime, OS, and concurrent applications.

## Application model-routing integration

The Node server refreshes host total RAM, currently free RAM, and logical CPU count before API requests. The TypeScript model router uses that live snapshot to classify the host and filter installed Ollama models against a conservative RAM estimate. Local chat inference and embeddings are protected by a fair concurrency gate: it limits simultaneous tasks by CPU capacity and estimated RAM per selected model, and serializes work when model memory is unknown. Ollama's reported model file size is preferred; parameter count and quantization are fallback inputs. Unknown model sizes receive a conservative estimate. Browser-only execution uses coarse `navigator.deviceMemory` and CPU hints because browsers do not expose exact free RAM.

The browser chat client no longer treats `navigator.onLine === false` as proof that the local API is unavailable; it still attempts same-origin local inference. The server remains responsible for selecting a local model or returning an explicit unavailable result. The Python adaptive profiler and TypeScript router are separate runtime entry points but follow the same safety principle: choose only an installed local model that fits the current estimated budget. Both fail closed rather than silently switching to cloud inference. Ollama discovery accepts loopback endpoints by default. A remote Ollama host is rejected unless the operator explicitly sets `ANNY_ALLOW_LAN_OLLAMA=true`, and even then only private IPv4/IPv6 or `.local` hosts are accepted; public internet endpoints remain rejected.

## Current limitations

- GPU detection is intentionally conservative: the adaptive profiler reports GPU memory/backend as unknown until a validated platform-specific detector supplies it. This avoids claiming acceleration that has not been detected.
- Model IDs and RAM estimates require verification against the supported Ollama/model-runtime versions and actual quantized files.
- The first automated tests exercise injected hardware profiles. They do not replace physical testing on low-, mid- and high-spec laptops.
- The app's other Python and TypeScript inference paths still need a complete audit to ensure every route obeys the same offline policy.
- Remote worker dispatch is blocked in OFFLINE_ONLY and strict LOCAL_FIRST modes. The OS-level outbound-network firewall/isolation layer, model installation UX, storage-volume selection, Windows/macOS/Linux packaging, and real inference benchmarks remain follow-up work. OFFLINE_ONLY blocks cloud inference and online provider probes in the app; it is not a firewall and does not prevent unrelated operating-system or application components from using the network.

## Offline capability boundaries

OFFLINE_ONLY prevents cloud inference; it does not magically provide a local model for every media task. Current honest boundaries:

- Text/chat and embeddings require compatible local Ollama models to be installed.
- Vision requires an installed local vision-capable model that fits the current RAM budget.
- Local vector/logo generation is available through the deterministic SVG pipeline. General raster image generation requires a separately installed local Stable Diffusion-compatible service; no cloud image provider is used as fallback.
- Music, instrumental, beat and SFX can use the deterministic local WAV synthesis path. Natural voice TTS is not certified offline in this implementation.
- Speech transcription requires a configured local STT engine such as whisper.cpp/whisper-cli. Groq, Gemini and Hugging Face transcription are blocked in OFFLINE_ONLY.
- Video can produce a storyboard/production plan, but real offline MP4 rendering is not certified here.

Unavailable local capabilities return an explicit unavailable/error status. They must not be described as completed media generation.

Install the minimal Python helper runtime on a device when using the Python diagnostics/orchestrator:

```bash
python -m pip install -r primary-anny/Anny/requirements-runtime.txt
python primary-anny/Anny/core/adaptive_runtime.py
```

This installs only local hardware/inference client dependencies. It does not download an LLM, enable a cloud provider, or require a cloud account. The main TypeScript server also reads host RAM/CPU through Node's built-in `os` module.

## Verification

Run from the repository root:

```bash
python -m unittest discover -s primary-anny/Anny/core -p 'test_*.py' -v
```

The CI workflow runs this suite on pull requests. CI now runs the adaptive hardware detection tests on Windows, macOS and Linux runners. This verifies OS-level resource detection in hosted environments, but does not replace physical-device certification. Physical-device certification must record OS, CPU, total/available RAM, GPU/VRAM, storage, model hash/tag, quantization, context length, peak memory, latency, and whether the test passed with outbound network access blocked.
