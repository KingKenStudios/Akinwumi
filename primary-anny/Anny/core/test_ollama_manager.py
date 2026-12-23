import sys
import unittest
from pathlib import Path
from unittest.mock import patch

# Make the Python application root importable when unittest discovers this file.
APP_ROOT = Path(__file__).resolve().parents[1]
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

from ollama_manager import OllamaManager


class OllamaManagerOfflineTests(unittest.TestCase):
    def setUp(self):
        self.manager = OllamaManager()

    def test_missing_model_never_triggers_automatic_download(self):
        with patch.object(self.manager, "is_model_available", return_value=False), \
             patch.object(self.manager, "pull_model") as pull, \
             patch.object(self.manager.client, "generate") as generate:
            result = self.manager.run_prompt("test prompt", model="llama3.2:3b")
        self.assertIn("OFFLINE_UNAVAILABLE", result)
        pull.assert_not_called()
        generate.assert_not_called()

    def test_explicit_pull_requires_download_opt_in(self):
        with patch.object(self.manager.client, "pull") as pull:
            with self.assertRaisesRegex(RuntimeError, "MODEL_DOWNLOAD_DISABLED"):
                self.manager.pull_model("llama3.2:3b")
        pull.assert_not_called()

    def test_ambiguous_model_alias_selects_a_smaller_installed_tag_on_low_ram(self):
        with patch.object(self.manager, "get_installed_model_names", return_value=[
            "llama3.2:1b", "llama3.2:3b"
        ]), patch("ollama_manager.AdaptiveRuntimeProfiler") as profiler:
            profiler.return_value.get_profile.return_value = {
                "resource_budget": {"usable_ram_budget_gb": 3.0}
            }
            selected, installed, budget = self.manager._resolve_safe_installed_model("llama3.2")
        self.assertTrue(installed)
        self.assertEqual(selected, "llama3.2:1b")
        self.assertEqual(budget, 3.0)

    def test_model_over_safe_ram_budget_is_not_run(self):
        with patch.object(self.manager, "is_model_available", return_value=True), \
             patch.object(self.manager, "_resolve_safe_installed_model", return_value=(None, True, 1.5)), \
             patch("ollama_manager.ollama.generate") as generate:
            result = self.manager.run_prompt("test prompt", model="qwen2.5:32b")
        self.assertIn("RESOURCE_LIMIT", result)
        generate.assert_not_called()


if __name__ == "__main__":
    unittest.main()
