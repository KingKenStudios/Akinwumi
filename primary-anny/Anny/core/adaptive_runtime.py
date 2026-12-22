"""Adaptive, local-first hardware profiling for Akinwumi.

This module only inspects local resources. It never probes the network, downloads
models, installs drivers, or silently selects a cloud provider. Recommendations
are advisory: the runtime must still verify that a model is installed and that
inference succeeds before reporting a capability as ready.
"""
from __future__ import annotations

import os
import platform
from dataclasses import asdict, dataclass
from typing import Any, Dict, Optional


@dataclass(frozen=True)
class HardwareSnapshot:
    os_name: str
    architecture: str
    logical_cores: int
    physical_cores: Optional[int]
    total_ram_gb: float
    available_ram_gb: float
    free_disk_gb: Optional[float] = None
    gpu_name: Optional[str] = None
    gpu_vram_gb: Optional[float] = None
    gpu_backend: Optional[str] = None


# Conservative approximate working-set budgets for quantized local models.
# These are planning estimates, not promises about tokens/sec or compatibility.
MODEL_CATALOG = (
    {"id": "tinyllama:1.1b", "ram_gb": 1.8, "vram_gb": 0.0, "class": "light"},
    {"id": "llama3.2:1b", "ram_gb": 2.5, "vram_gb": 0.0, "class": "light"},
    {"id": "llama3.2:3b", "ram_gb": 4.5, "vram_gb": 0.0, "class": "balanced"},
    {"id": "qwen2.5:7b", "ram_gb": 8.5, "vram_gb": 6.0, "class": "advanced"},
    {"id": "qwen2.5:14b", "ram_gb": 16.0, "vram_gb": 12.0, "class": "advanced"},
    {"id": "qwen2.5:32b", "ram_gb": 28.0, "vram_gb": 24.0, "class": "workstation"},
)


class AdaptiveRuntimeProfiler:
    """Build a repeatable resource profile from real or injected measurements."""

    def __init__(self, snapshot: Optional[HardwareSnapshot] = None) -> None:
        self.snapshot = snapshot or self.detect()

    @staticmethod
    def detect() -> HardwareSnapshot:
        try:
            import psutil  # Optional: provide a useful error if not installed.
        except ImportError as exc:
            raise RuntimeError(
                "Hardware profiling requires psutil. Install it locally; "
                "no network access is performed by this module."
            ) from exc

        vm = psutil.virtual_memory()
        disk_path = os.path.abspath(os.sep)
        try:
            disk = psutil.disk_usage(disk_path)
            free_disk = disk.free / (1024 ** 3)
        except (OSError, AttributeError):
            free_disk = None

        logical = psutil.cpu_count(logical=True) or 1
        physical = psutil.cpu_count(logical=False)
        return HardwareSnapshot(
            os_name=platform.system(),
            architecture=platform.machine(),
            logical_cores=int(logical),
            physical_cores=int(physical) if physical else None,
            total_ram_gb=round(vm.total / (1024 ** 3), 2),
            available_ram_gb=round(vm.available / (1024 ** 3), 2),
            free_disk_gb=round(free_disk, 2) if free_disk is not None else None,
            # GPU details stay unknown unless a separately validated detector
            # supplies them. Integrated/shared memory is not misreported as VRAM.
            gpu_name=None,
            gpu_vram_gb=None,
            gpu_backend=None,
        )

    def get_profile(self) -> Dict[str, Any]:
        s = self.snapshot
        # Reserve RAM for the OS, desktop and other applications. Use current
        # available memory as a second cap so a busy laptop is not overcommitted.
        reserve = max(1.5, min(4.0, s.total_ram_gb * 0.20))
        budget = max(0.0, min(s.total_ram_gb - reserve,
                              s.available_ram_gb - 1.0))
        if s.total_ram_gb < 4 or s.logical_cores < 2:
            tier = "LEGACY"
        elif budget < 2.0:
            tier = "MINIMAL"
        elif budget < 4.0:
            tier = "LOW"
        elif budget < 8.0:
            tier = "MEDIUM"
        elif budget < 16.0:
            tier = "HIGH"
        else:
            tier = "ULTRA"

        eligible = []
        for model in MODEL_CATALOG:
            ram_ok = budget >= model["ram_gb"]
            # Do not require a GPU for CPU inference. If a model's GPU
            # requirement is used, it is only eligible when VRAM is known.
            eligible.append({**model, "eligible": ram_ok})

        eligible_models = [m for m in eligible if m["eligible"]]
        # Conservative CPU concurrency. Leave at least one logical core idle.
        concurrency = max(1, min(4, s.logical_cores - 1))
        if budget < 4:
            concurrency = 1
        if budget < 2:
            concurrency = 1

        free_disk = s.free_disk_gb
        disk_ok = free_disk is not None and free_disk >= 3.0
        if tier == "LEGACY" or not eligible_models:
            selected = None
            local_inference = False
        else:
            selected = eligible_models[-1]["id"]
            local_inference = True

        return {
            "schema_version": 1,
            "tier": tier,
            "mode": "LOCAL_FIRST",
            "network_required": False,
            "automatic_model_downloads": False,
            "cloud_fallback": False,
            "hardware": asdict(s),
            "resource_budget": {
                "reserved_ram_gb": round(reserve, 2),
                "usable_ram_budget_gb": round(budget, 2),
                "max_parallel_tasks": concurrency,
                "free_disk_sufficient_for_model_install": disk_ok,
            },
            "local_inference": {
                "recommended_model": selected,
                "eligible_models": [m["id"] for m in eligible_models],
                "available": local_inference,
                "status": "RECOMMENDED_NOT_VERIFIED" if local_inference else "NO_SAFE_MODEL_BUDGET",
            },
            "capability_policy": {
                "text_chat": "READY_TO_CHECK" if local_inference else "LIMITED",
                "vision": "ON_DEMAND_ONLY" if budget >= 8 else "DEFERRED",
                "speech": "ON_DEMAND_ONLY" if budget >= 4 else "DEFERRED",
                "large_creative_models": "ON_DEMAND_ONLY" if budget >= 16 else "DEFERRED",
            },
            "model_catalog": eligible,
            "limitations": [
                "Model recommendations are estimates; installed-model checks and real inference tests are still required.",
                "GPU acceleration is not assumed when GPU memory/backend are unknown.",
                "A model must not be downloaded automatically; installation requires an explicit user action.",
                "Offline mode must block outbound network access at the application boundary as well as disable cloud providers.",
            ],
        }


def get_adaptive_hardware_profile() -> Dict[str, Any]:
    """Convenience entry point used by installers and diagnostics."""
    return AdaptiveRuntimeProfiler().get_profile()


if __name__ == "__main__":
    import json
    print(json.dumps(get_adaptive_hardware_profile(), indent=2))
