"""
ANNY - INTELLIGENT NEURAL ROUTER
Filename: ai_router.py
Description: Dynamic model orchestration based on hardware telemetry and task priority.
"""

import time
import logging
from typing import Dict, Any, List, Optional
from dataclasses import dataclass

from ai.ollama_client import OllamaClient

@dataclass
class ModelConfig:
    name: str
    min_ram: int
    vram_req: int
    tier_min: str
    priority: int

class AIRouter:
    """
    Orchestrates request routing between various offline-first models.
    """
    
    def __init__(self, hardware_profile: Dict[str, Any]):
        self.profile = hardware_profile
        self.logger = self._setup_logger()
        self.circuit_open = False
        self.error_count = 0
        self.ollama = OllamaClient()
        
        # Static Model Registry
        self.models = [
            ModelConfig("tinyllama", 2, 0, "MINIMAL", 1),
            ModelConfig("phi4", 4, 0, "LOW", 2),
            ModelConfig("llama3.2", 8, 4, "MEDIUM", 3),
            ModelConfig("llama3.3", 16, 8, "HIGH", 4),
            ModelConfig("qwen2.5", 8, 4, "MEDIUM", 3),
            ModelConfig("qwen3.5", 16, 12, "ULTRA", 5),
            ModelConfig("deepseek-coder", 8, 4, "MEDIUM", 4)
        ]

    def _setup_logger(self):
        logging.basicConfig(level=logging.INFO)
        return logging.getLogger("Anny.Router")

    def select_model(self, task_type: str = "general", pref_latency: bool = False) -> Optional[str]:
        """Select only a model that fits the supplied adaptive hardware budget."""
        adaptive = self.profile.get("adaptive_runtime", self.profile)
        eligible_ids = adaptive.get("local_inference", {}).get("eligible_models")
        if isinstance(eligible_ids, list):
            if not eligible_ids:
                return None
            if task_type == "coding":
                coder = next((name for name in eligible_ids if "coder" in name), None)
                if coder:
                    return coder
            if pref_latency:
                return eligible_ids[0]
            return eligible_ids[-1]
        else:
            budget = adaptive.get("resource_budget", {}).get("usable_ram_budget_gb")
            if budget is None:
                budget = self.profile.get("ram", {}).get("total_gb", 0)
            hardware = adaptive.get("hardware", {})
            gpu_vram = hardware.get("gpu_vram_gb") or 0
            candidates = [
                m for m in self.models
                if budget >= m.min_ram and (m.vram_req == 0 or gpu_vram >= m.vram_req)
            ]

        if not candidates:
            return None

        if task_type == "coding":
            coder = next((m for m in candidates if "coder" in m.name), None)
            if coder:
                return coder.name
        if pref_latency:
            return min(candidates, key=lambda item: item.min_ram).name
        return max(candidates, key=lambda item: item.priority).name

    def route_request(self, prompt: str, task: str = "general") -> Dict[str, Any]:
        """Run actual local inference only when an eligible model is installed."""
        if self.circuit_open:
            return {"status": "CIRCUIT_BREAKER_ACTIVE", "error": "CIRCUIT_BREAKER_ACTIVE"}

        model = self.select_model(task)
        if model is None:
            return {
                "status": "NO_SAFE_LOCAL_MODEL_BUDGET",
                "network_required": False,
                "automatic_model_downloads": False,
            }
        installed = self.ollama.list_local_models()
        installed_model = next(
            (
                name for name in installed
                if name == model or (":" not in model and name == model + ":latest")
            ),
            None,
        )
        if installed_model is None:
            return {
                "status": "MODEL_NOT_INSTALLED",
                "model": model,
                "installed_models": installed,
                "network_required": False,
                "automatic_model_downloads": False,
                "message": "No matching local model is installed. Install it explicitly to enable offline inference.",
            }

        try:
            self.logger.info("Running local inference with %s", installed_model)
            content = self.ollama.chat(
                [{"role": "user", "content": prompt}],
                model=installed_model,
            )
            if content.startswith("Error:"):
                self.error_count += 1
                if self.error_count >= 3:
                    self.circuit_open = True
                return {
                    "status": "LOCAL_INFERENCE_FAILED",
                    "model": installed_model,
                    "error": content,
                    "network_required": False,
                }
            self.error_count = 0
            return {
                "status": "success",
                "model": installed_model,
                "content": content,
                "offline": True,
                "network_required": False,
            }
        except Exception as exc:
            self.error_count += 1
            if self.error_count >= 3:
                self.circuit_open = True
            self.logger.exception("Local inference failed")
            return {
                "status": "LOCAL_INFERENCE_FAILED",
                "model": installed_model,
                "error": str(exc),
                "network_required": False,
            }

    def fallback_model(self) -> str:
        """Determines the most stable low-range fallback."""
        return "tinyllama"

    def estimate_resources(self, model_name: str) -> Dict[str, str]:
        """Estimate resource impact of a specific model."""
        model = next((m for m in self.models if m.name == model_name), self.models[0])
        return {
            "ram_impact": f"{model.min_ram}GB",
            "vram_impact": f"{model.vram_req}GB",
            "tier_target": model.tier_min
        }

if __name__ == "__main__":
    # Mock Profile for Testing
    mock_profile = {
        "tier": "MEDIUM",
        "ram": {"total_gb": 16},
        "gpu": [{"name": "RTX 3060", "vram_total": 6144}]
    }
    
    router = AIRouter(mock_profile)
    selected = router.select_model(task_type="coding")
    print(f"Status: Neural Router Synchronized.")
    print(f"Task: Coding -> Selected: {selected}")
    print(f"Resource Estimates: {router.estimate_resources(selected)}")
