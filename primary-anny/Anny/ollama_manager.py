"""
ANNY - NEURAL OLLAMA MANAGER
Filename: ollama_manager.py
Description: Robust lifecycle management and inference orchestration for local Ollama models.
"""

import os
import time
import json
import logging
import subprocess
import psutil
import requests
import ollama

from core.adaptive_runtime import AdaptiveRuntimeProfiler, MODEL_CATALOG
from typing import Generator, List, Dict, Any, Optional, Union

class OllamaManager:
    """
    Manages local Ollama installation, service state, model synchronization, 
    and high-performance inference.
    """
    
    def __init__(self, default_model: str = "llama3.2"):
        self.default_model = default_model
        self.host = "http://localhost:11434"
        self._setup_logging()

    def _setup_logging(self):
        logging.basicConfig(level=logging.INFO)
        self.logger = logging.getLogger("Anny.OllamaManager")

    def ensure_ollama(self) -> bool:
        """
        Detects installation and starts the service if inactive.
        Returns True if service is reactive.
        """
        if self.check_health():
            return True

        self.logger.info("Status: Ollama service inactive. Attempting auto-start...")
        try:
            # Platform-specific start logic
            if os.name == 'nt':  # Windows
                subprocess.Popen(["ollama", "serve"], creationflags=subprocess.CREATE_NEW_CONSOLE)
            else:  # Linux/Mac
                subprocess.Popen(["ollama", "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            
            # Wait for warm-up
            for i in range(10):
                time.sleep(2)
                if self.check_health():
                    self.logger.info("Status: Ollama service successfully initialized.")
                    return True
        except Exception as e:
            self.logger.error(f"Error: Failed to launch local brain. {str(e)}")
        
        return False

    def check_health(self) -> bool:
        """Verifies API responsiveness."""
        try:
            response = requests.get(f"{self.host}/api/tags", timeout=3)
            return response.status_code == 200
        except:
            return False

    def pull_model(self, model_name: str, *, allow_download: bool = False) -> bool:
        """
        Download a model only after an explicit caller opt-in.
        Normal inference never invokes this method automatically.
        """
        if not allow_download:
            raise RuntimeError(
                "MODEL_DOWNLOAD_DISABLED: pass allow_download=True only when you explicitly want to download this model."
            )
        self.logger.info(f"Status: Explicitly downloading model {model_name}...")
        try:
            ollama.pull(model_name)
            self.logger.info(f"Status: Model {model_name} successfully installed.")
            return True
        except Exception as e:
            self.logger.error(f"Model download failed: {e}")
            return False

    def get_installed_model_names(self) -> List[str]:
        """Return model tags already present in the local Ollama store."""
        try:
            models = ollama.list()
            items = models.get('models', []) if isinstance(models, dict) else getattr(models, 'models', [])
            names = []
            for item in items:
                if isinstance(item, dict):
                    name = item.get('name') or item.get('model') or ''
                else:
                    name = getattr(item, 'name', None) or getattr(item, 'model', None) or ''
                if name:
                    names.append(str(name))
            return names
        except Exception:
            return []

    def is_model_available(self, model_name: str) -> bool:
        """Checks whether the model is already present in the local Ollama vault."""
        return any(
            name == model_name or name.split(':')[0] == model_name.split(':')[0]
            for name in self.get_installed_model_names()
        )

    def _resolve_safe_installed_model(self, requested_model: str):
        """Choose the strongest installed tag matching the request that fits this device."""
        installed = self.get_installed_model_names()
        exact = [name for name in installed if name == requested_model]
        candidates = exact or [
            name for name in installed
            if name.split(':')[0] == requested_model.split(':')[0]
        ]
        profile = AdaptiveRuntimeProfiler().get_profile()
        budget = profile['resource_budget']['usable_ram_budget_gb']
        safe = [
            name for name in candidates
            if self._required_model_ram_gb(name) <= budget
        ]
        selected = max(safe, key=self._required_model_ram_gb) if safe else None
        return selected, bool(candidates), budget

    def _required_model_ram_gb(self, model_name: str) -> float:
        """Use the most conservative matching catalog estimate for ambiguous tags."""
        exact = [item['ram_gb'] for item in MODEL_CATALOG if item['id'] == model_name]
        if exact:
            return float(exact[0])
        base = model_name.split(':')[0]
        matches = [item['ram_gb'] for item in MODEL_CATALOG if item['id'].split(':')[0] == base]
        return float(max(matches)) if matches else 8.0

    def _model_fits_current_hardware(self, model_name: str) -> bool:
        profile = AdaptiveRuntimeProfiler().get_profile()
        budget = profile['resource_budget']['usable_ram_budget_gb']
        return budget >= self._required_model_ram_gb(model_name)

    def run_prompt(self, prompt: str, model: Optional[str] = None, system: str = "") -> str:
        """Run inference only with an already-installed model that fits safe RAM."""
        requested_model = model or self.default_model
        target_model, installed_match, budget = self._resolve_safe_installed_model(requested_model)
        if not installed_match:
            return (
                f"OFFLINE_UNAVAILABLE: Model '{requested_model}' is not installed locally. "
                "Install or transfer a model explicitly; Akinwumi will not download it automatically."
            )
        if not target_model:
            required = self._required_model_ram_gb(requested_model)
            return (
                f"RESOURCE_LIMIT: No installed tag for '{requested_model}' fits this device. "
                f"The conservative estimate is {required:.1f} GB and the current safe RAM budget is {budget:.1f} GB."
            )

        try:
            response = ollama.generate(
                model=target_model,
                prompt=prompt,
                system=system,
                options={"temperature": 0.7}
            )
            content = response.get('response', '') if isinstance(response, dict) else getattr(response, 'response', '')
            return str(content)
        except Exception as e:
            self.logger.error(f"Error: Inference failed. {str(e)}")
            return f"[NEURAL_ERROR] Local brain lost. {str(e)}"

    def stream_response(self, prompt: str, model: Optional[str] = None) -> Generator[str, None, None]:
        """Stream only from an installed local model that fits the current RAM budget."""
        requested_model = model or self.default_model
        target_model, installed_match, budget = self._resolve_safe_installed_model(requested_model)
        if not installed_match:
            yield f"OFFLINE_UNAVAILABLE: Model '{requested_model}' is not installed locally."
            return
        if not target_model:
            yield f"RESOURCE_LIMIT: No installed tag for '{requested_model}' fits the safe RAM budget ({budget:.1f} GB)."
            return
        try:
            stream = ollama.generate(model=target_model, prompt=prompt, stream=True)
            for chunk in stream:
                if isinstance(chunk, dict):
                    yield str(chunk.get('response', ''))
                else:
                    yield str(getattr(chunk, 'response', ''))
        except Exception as e:
            yield f"\n[LOCAL_INFERENCE_ERROR] Stream failed: {str(e)}"

    def get_system_load(self) -> Dict[str, float]:
        """Telemetry for resource monitoring."""
        return {
            "cpu_percent": psutil.cpu_percent(),
            "ram_percent": psutil.virtual_memory().percent
        }

if __name__ == "__main__":
    # Internal validation logic
    manager = OllamaManager()
    if manager.ensure_ollama():
        print("Anny Neural Manager: ONLINE")
        # Example Sync Call
        # resp = manager.run_prompt("Self-diagnose system health.")
        # print(f"Brain: {resp}")
        
        # Example Stream
        # print("Streaming Think...")
        # for chunk in manager.stream_response("Explain LOTO safety."):
        #     print(chunk, end="", flush=True)
    else:
        print("Anny Neural Manager: OFFLINE (Check Installation)")
