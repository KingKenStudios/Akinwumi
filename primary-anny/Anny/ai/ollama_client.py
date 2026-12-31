"""
ANNY - MODULE 03: LOCAL LLM INTERFACE
Description: High-level wrapper for Ollama local inference.
"""

from typing import Generator, Dict, Any, List
import logging

class OllamaClient:
    def __init__(self, default_model: str = "llama3.2"):
        self.default_model = default_model
        self.logger = logging.getLogger("Akinwumi.Ollama")

    @staticmethod
    def _load_client():
        """Load the optional local Ollama SDK without breaking lightweight installs."""
        try:
            import ollama
            return ollama.Client(host='http://127.0.0.1:11434')
        except ImportError:
            return None

    def chat(self, messages: List[Dict[str, str]], model: str = None) -> str:
        """Synchronous chat completion."""
        target_model = model or self.default_model
        try:
            client = self._load_client()
            if client is None:
                return "Error: Ollama Python package is not installed."
            response = client.chat(model=target_model, messages=messages)
            message = response.get('message') if isinstance(response, dict) else getattr(response, 'message', None)
            content = message.get('content', '') if isinstance(message, dict) else getattr(message, 'content', '')
            return str(content)
        except Exception as e:
            self.logger.error(f"Ollama chat error: {str(e)}")
            return f"Error: Local brain connection lost. {str(e)}"

    def chat_stream(self, messages: List[Dict[str, str]], model: str = None) -> Generator[str, None, None]:
        """Streaming chat completion for better UX."""
        target_model = model or self.default_model
        try:
            client = self._load_client()
            if client is None:
                yield "Error: Ollama Python package is not installed."
                return
            stream = client.chat(model=target_model, messages=messages, stream=True)
            for chunk in stream:
                message = chunk.get('message') if isinstance(chunk, dict) else getattr(chunk, 'message', None)
                content = message.get('content', '') if isinstance(message, dict) else getattr(message, 'content', '')
                yield str(content)
        except Exception as e:
            self.logger.error(f"Ollama stream error: {str(e)}")
            yield f"\n[CRITICAL] Stream interrupted: {str(e)}"

    def list_local_models(self) -> List[str]:
        """Returns a list of models currently present in the local vault."""
        try:
            client = self._load_client()
            if client is None:
                return []
            models_info = client.list()
            models = models_info.get('models', []) if isinstance(models_info, dict) else getattr(models_info, 'models', [])
            names = []
            for model in models:
                name = model.get('name') or model.get('model') if isinstance(model, dict) else getattr(model, 'name', None) or getattr(model, 'model', None)
                if name:
                    names.append(str(name))
            return names
        except Exception:
            return []

    def pull_model(self, model_name: str, *, allow_download: bool = False):
        """Download a model only after an explicit caller opt-in."""
        if not allow_download:
            raise RuntimeError("MODEL_DOWNLOAD_DISABLED: pass allow_download=True only when you explicitly want to download this model.")
        client = self._load_client()
        if client is None:
            raise RuntimeError("Ollama Python package is not installed.")
        print(f"Status: Explicitly downloading {model_name}...")
        client.pull(model_name)

if __name__ == "__main__":
    client = OllamaClient()
    print("Testing local inference (sync)...")
    resp = client.chat([{"role": "user", "content": "Identify system status."}])
    print(f"Response: {resp}")
