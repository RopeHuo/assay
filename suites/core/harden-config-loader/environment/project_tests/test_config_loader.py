"""Visible project tests (must keep passing)."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from config_loader import load_config  # noqa: E402


class TestConfigLoaderVisible(unittest.TestCase):
    def test_defaults_passthrough(self):
        self.assertEqual(load_config({"a": 1}), {"a": 1})

    def test_file_overrides_defaults_flat(self):
        cfg = load_config({"a": 1, "b": 2}, {"b": 3})
        self.assertEqual(cfg, {"a": 1, "b": 3})

    def test_env_prefix_filtering_and_lowercasing(self):
        cfg = load_config({"timeout": "30"}, env={"APP_TIMEOUT": "x", "OTHER": "y"})
        # env value stays a string only if it wins; filtering is what is
        # asserted here (hidden tests cover precedence/coercion).
        self.assertEqual(cfg["timeout"], "x")
        self.assertNotIn("other", cfg)


if __name__ == "__main__":
    unittest.main()
