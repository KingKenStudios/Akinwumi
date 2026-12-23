import unittest

from adaptive_runtime import AdaptiveRuntimeProfiler, HardwareSnapshot


def snapshot(ram, available, cores=8, disk=100, vram=None):
    return HardwareSnapshot(
        os_name="TestOS",
        architecture="x86_64",
        logical_cores=cores,
        physical_cores=max(1, cores // 2),
        total_ram_gb=ram,
        available_ram_gb=available,
        free_disk_gb=disk,
        gpu_name="Test GPU" if vram is not None else None,
        gpu_vram_gb=vram,
        gpu_backend="test" if vram is not None else None,
    )


class AdaptiveRuntimeTests(unittest.TestCase):
    def test_real_host_detection_reports_valid_cross_platform_resources(self):
        detected = AdaptiveRuntimeProfiler.detect()
        self.assertTrue(detected.os_name)
        self.assertTrue(detected.architecture)
        self.assertGreaterEqual(detected.logical_cores, 1)
        self.assertGreater(detected.total_ram_gb, 0)
        self.assertGreater(detected.available_ram_gb, 0)
        self.assertLessEqual(detected.available_ram_gb, detected.total_ram_gb)

    def test_low_memory_device_gets_small_or_no_model_without_cloud(self):
        profile = AdaptiveRuntimeProfiler(snapshot(4, 2.1, cores=2)).get_profile()
        self.assertEqual(profile["mode"], "LOCAL_FIRST")
        self.assertFalse(profile["network_required"])
        self.assertFalse(profile["cloud_fallback"])
        self.assertFalse(profile["automatic_model_downloads"])
        self.assertLessEqual(profile["resource_budget"]["max_parallel_tasks"], 1)
        self.assertNotIn("qwen2.5:7b", profile["local_inference"]["eligible_models"])

    def test_mid_range_device_uses_current_available_ram_not_total_only(self):
        busy = AdaptiveRuntimeProfiler(snapshot(16, 3.0)).get_profile()
        free = AdaptiveRuntimeProfiler(snapshot(16, 13.0)).get_profile()
        self.assertLessEqual(
            len(busy["local_inference"]["eligible_models"]),
            len(free["local_inference"]["eligible_models"]),
        )
        self.assertNotIn("qwen2.5:14b", busy["local_inference"]["eligible_models"])

    def test_workstation_can_qualify_for_larger_local_models(self):
        profile = AdaptiveRuntimeProfiler(snapshot(64, 55, cores=24, vram=24)).get_profile()
        self.assertIn("qwen2.5:32b", profile["local_inference"]["eligible_models"])
        self.assertEqual(profile["tier"], "ULTRA")

    def test_gpu_is_not_invented_when_unknown(self):
        profile = AdaptiveRuntimeProfiler(snapshot(16, 12)).get_profile()
        self.assertIsNone(profile["hardware"]["gpu_vram_gb"])

    def test_disk_and_low_memory_are_reported(self):
        profile = AdaptiveRuntimeProfiler(snapshot(8, 2.5, disk=1.0)).get_profile()
        self.assertFalse(profile["resource_budget"]["free_disk_sufficient_for_model_install"])
        self.assertEqual(profile["local_inference"]["status"], "NO_SAFE_MODEL_BUDGET")

    def test_unknown_disk_space_is_not_certified_for_model_install(self):
        profile = AdaptiveRuntimeProfiler(snapshot(16, 12, disk=None)).get_profile()
        self.assertFalse(profile["resource_budget"]["free_disk_sufficient_for_model_install"])

    def test_sixteen_gigabyte_laptop_is_profiled_from_available_memory(self):
        profile = AdaptiveRuntimeProfiler(snapshot(16, 13)).get_profile()
        self.assertEqual(profile["tier"], "HIGH")
        self.assertIn("qwen2.5:7b", profile["local_inference"]["eligible_models"])
        self.assertNotIn("qwen2.5:14b", profile["local_inference"]["eligible_models"])

    def test_no_network_or_download_side_effects_are_advertised(self):
        profile = AdaptiveRuntimeProfiler(snapshot(32, 28)).get_profile()
        self.assertFalse(profile["network_required"])
        self.assertFalse(profile["automatic_model_downloads"])
        self.assertFalse(profile["cloud_fallback"])


if __name__ == "__main__":
    unittest.main()
