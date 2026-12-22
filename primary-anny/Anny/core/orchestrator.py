"""Local-first inference orchestration with explicit capability reporting."""
import time
from typing import Dict, Any, Optional

from pydantic import BaseModel
from core.hardware import HardwareEngine
from ai.llama_cpp_engine import LlamaCppEngineManager
from ai.ollama_client import OllamaClient


class AIResponse(BaseModel):
    content: str
    engine: str
    model: str
    latency: float
    offline: bool


class NeuralOrchestrator:
    def __init__(self):
        self.hardware = HardwareEngine()
        self.llama_engine = LlamaCppEngineManager()
        self.ollama = OllamaClient()
        self.system_prompt = "You are Akinwumi, a local-first universal intelligence."
        self.active_tier = self.hardware.profile.tier

    def route_request(self, prompt: str, task_type: str = "general") -> Dict[str, Any]:
        """Choose only an eligible model already installed on this device."""
        eligible = self.hardware.profile.recommended_models
        if not eligible:
            return {
                "status": "NO_SAFE_LOCAL_MODEL_BUDGET",
                "model": None,
                "engine": None,
                "offline_priority": True,
                "network_required": False,
                "automatic_model_downloads": False,
            }

        installed = self.ollama.list_local_models()
        installed_by_base = {name.split(":")[0] for name in installed}
        preferred = eligible[0]
        if task_type in ("code", "coding"):
            preferred = next((m for m in eligible if "coder" in m), preferred)

        selected = next(
            (
                installed_name for installed_name in installed
                if any(
                    installed_name == candidate
                    or installed_name.split(":")[0] == candidate.split(":")[0]
                    for candidate in eligible
                )
            ),
            None,
        )
        if selected is None:
            return {
                "status": "MODEL_NOT_INSTALLED",
                "model": preferred,
                "eligible_models": eligible,
                "installed_models": installed,
                "engine": "Ollama",
                "offline_priority": True,
                "network_required": False,
                "automatic_model_downloads": False,
                "message": "Install an eligible model explicitly before local inference.",
            }

        backend = self.llama_engine.select_backend(
            has_nvidia=self.hardware.profile.gpu_available,
            has_vulkan="vulkan" in self.llama_engine.backends,
        )
        return {
            "status": "READY",
            "model": selected,
            "engine": "Ollama",
            "llama_cpp_path": backend,
            "offline_priority": True,
            "network_required": False,
            "automatic_model_downloads": False,
        }

    async def think(self, prompt: str, context: Optional[Dict] = None) -> AIResponse:
        """Run real local Ollama inference; never fabricate a successful answer."""
        route = self.route_request(prompt)
        model = route.get("model") or "none"
        if route["status"] != "READY":
            return AIResponse(
                content=route.get("message", route["status"]),
                engine="none",
                model=model,
                latency=0.0,
                offline=True,
            )

        messages = [{"role": "system", "content": self.system_prompt}]
        if context and isinstance(context.get("messages"), list):
            messages.extend(context["messages"])
        messages.append({"role": "user", "content": prompt})
        started = time.monotonic()
        result = self.ollama.chat(messages, model=route["model"])
        elapsed = time.monotonic() - started
        failed = result.startswith("Error:")
        return AIResponse(
            content=result,
            engine="Ollama",
            model=route["model"],
            latency=round(elapsed, 3),
            offline=True,
        )


if __name__ == "__main__":
    orchestrator = NeuralOrchestrator()
    print(f"Orchestrator active. System tier: {orchestrator.active_tier}")
    print(orchestrator.route_request("Write a Python script", "code"))
