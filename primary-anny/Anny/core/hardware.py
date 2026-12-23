"""Compatibility facade over Akinwumi's adaptive local-first profiler.

The profile is advisory and conservative. Unknown GPU information is treated
as unavailable; this module never downloads models or configures cloud fallback.
"""
from typing import Any, Dict, List, Optional

import psutil
from pydantic import BaseModel

from core.adaptive_runtime import AdaptiveRuntimeProfiler


class HardwareProfile(BaseModel):
    tier: str
    cpu_cores: int
    ram_total_gb: float
    available_ram_gb: float
    usable_ram_budget_gb: float
    gpu_available: bool
    gpu_vram_gb: float
    recommended_models: List[str]
    selected_model: Optional[str] = None
    max_parallel_tasks: int = 1
    network_required: bool = False
    automatic_model_downloads: bool = False
    cloud_fallback: bool = False


class HardwareEngine:
    def __init__(self):
        self.adaptive_profile = AdaptiveRuntimeProfiler().get_profile()
        self.profile = self.detect_profile()

    def get_gpu_info(self) -> Dict[str, Any]:
        hardware = self.adaptive_profile["hardware"]
        vram = hardware.get("gpu_vram_gb")
        backend = hardware.get("gpu_backend")
        # Unknown or shared graphics memory is not treated as dedicated VRAM.
        return {
            "available": bool(vram and vram > 0 and backend),
            "vram": float(vram or 0.0),
            "name": hardware.get("gpu_name"),
            "backend": backend,
        }

    def detect_profile(self) -> HardwareProfile:
        adaptive = self.adaptive_profile
        hardware = adaptive["hardware"]
        budget = adaptive["resource_budget"]
        models = adaptive["local_inference"]["eligible_models"]
        # Smallest eligible model is the safest default for CPU-constrained
        # systems. The selector can choose a larger one for explicit tasks.
        return HardwareProfile(
            tier=adaptive["tier"],
            cpu_cores=hardware["logical_cores"],
            ram_total_gb=hardware["total_ram_gb"],
            available_ram_gb=hardware["available_ram_gb"],
            usable_ram_budget_gb=budget["usable_ram_budget_gb"],
            gpu_available=self.get_gpu_info()["available"],
            gpu_vram_gb=self.get_gpu_info()["vram"],
            recommended_models=models,
            selected_model=models[-1] if models else None,
            max_parallel_tasks=budget["max_parallel_tasks"],
            network_required=False,
            automatic_model_downloads=False,
            cloud_fallback=False,
        )

    def get_current_load(self) -> Dict[str, float]:
        return {
            "cpu_usage": psutil.cpu_percent(interval=0.2),
            "ram_usage": psutil.virtual_memory().percent,
            "available_ram_gb": round(psutil.virtual_memory().available / (1024 ** 3), 2),
        }


if __name__ == "__main__":
    engine = HardwareEngine()
    print(f"Akinwumi hardware tier: {engine.profile.tier}")
    print(f"Eligible local models: {engine.profile.recommended_models}")
    print(f"Resource load: {engine.get_current_load()}")
