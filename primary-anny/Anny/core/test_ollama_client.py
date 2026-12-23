import sys
import unittest
from pathlib import Path
from unittest.mock import patch

APP_ROOT = Path(__file__).resolve().parents[1]
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

from ai.ollama_client import OllamaClient


class OllamaClientOfflineTests(unittest.TestCase):
    def test_python_client_is_pinned_to_loopback(self):
        with patch("ollama.Client") as client_factory:
            OllamaClient._load_client()
        client_factory.assert_called_once_with(host="http://127.0.0.1:11434")

    def test_model_download_requires_explicit_opt_in(self):
        with patch("ollama.Client") as client_factory:
            with self.assertRaisesRegex(RuntimeError, "MODEL_DOWNLOAD_DISABLED"):
                OllamaClient().pull_model("llama3.2:3b")
        client_factory.assert_not_called()

    def test_explicit_download_uses_only_local_ollama_client(self):
        with patch("ollama.Client") as client_factory:
            OllamaClient().pull_model("llama3.2:3b", allow_download=True)
        client_factory.assert_called_once_with(host="http://127.0.0.1:11434")
        client_factory.return_value.pull.assert_called_once_with("llama3.2:3b")


if __name__ == "__main__":
    unittest.main()
