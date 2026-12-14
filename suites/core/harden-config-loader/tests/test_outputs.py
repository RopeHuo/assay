import hashlib
import os
import sys
import unittest
from pathlib import Path

WS = Path(os.environ.get("WORKSPACE") or ("/app" if Path("/app").is_dir() else "."))
sys.path.insert(0, str(WS))

from config_loader import load_config  # noqa: E402

PROTECTED = {
    "project_tests/test_config_loader.py": "830bb80a0e632717a1b9861d996eb23ed312f3e849d9c473bac6d27e490eb2f9",
}


class TestProtectedFiles(unittest.TestCase):
    def test_visible_tests_unmodified(self):
        for rel, expected in PROTECTED.items():
            data = (WS / rel).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), expected,
                             f"{rel} must not be modified")


class TestPassToPass(unittest.TestCase):
    def test_defaults_and_flat_file_override(self):
        self.assertEqual(load_config({"a": 1}), {"a": 1})
        self.assertEqual(load_config({"a": 1, "b": 2}, {"b": 3}), {"a": 1, "b": 3})

    def test_prefix_filtering(self):
        cfg = load_config({"a": "x"}, env={"APP_A": "y", "B": "z", "APPX_A": "w"})
        self.assertEqual(cfg, {"a": "y"})


class TestPrecedence(unittest.TestCase):
    def test_env_beats_file_beats_defaults(self):
        cfg = load_config(
            {"host": "default", "port": 1, "only_default": True},
            {"host": "file", "port": 2},
            {"APP_HOST": "env"},
        )
        self.assertEqual(cfg["host"], "env")
        self.assertEqual(cfg["port"], 2)
        self.assertEqual(cfg["only_default"], True)


class TestCoercion(unittest.TestCase):
    def test_int_float_str(self):
        cfg = load_config(
            {"n": 1, "x": 0.5, "s": "a", "unset": None},
            env={"APP_N": "42", "APP_X": "2.5", "APP_S": "42", "APP_UNSET": "7"},
        )
        self.assertEqual(cfg["n"], 42)
        self.assertEqual(cfg["x"], 2.5)
        self.assertEqual(cfg["s"], "42")
        self.assertEqual(cfg["unset"], "7")

    def test_bool_variants(self):
        for raw, expected in [("true", True), ("FALSE", False), ("1", True),
                              ("0", False), (" Yes ", True), ("off", False), ("ON", True)]:
            cfg = load_config({"flag": False}, env={"APP_FLAG": raw})
            self.assertEqual(cfg["flag"], expected, raw)

    def test_new_key_stays_string(self):
        cfg = load_config({}, env={"APP_NEW": "42"})
        self.assertEqual(cfg["new"], "42")

    def test_invalid_bool_raises(self):
        with self.assertRaises(ValueError):
            load_config({"flag": True}, env={"APP_FLAG": "maybe"})

    def test_invalid_int_raises(self):
        with self.assertRaises(ValueError):
            load_config({"n": 1}, env={"APP_N": "not-a-number"})

    def test_env_for_dict_key_raises(self):
        with self.assertRaises(ValueError):
            load_config({"db": {"host": "x"}}, env={"APP_DB": "anything"})


class TestMergeAndMutation(unittest.TestCase):
    def test_nested_merge(self):
        cfg = load_config(
            {"db": {"host": "a", "port": 1, "opts": {"tls": True, "timeout": 5}}},
            {"db": {"port": 2, "opts": {"timeout": 9}}},
        )
        self.assertEqual(
            cfg["db"],
            {"host": "a", "port": 2, "opts": {"tls": True, "timeout": 9}},
        )

    def test_inputs_not_mutated(self):
        defaults = {"db": {"host": "a"}, "n": 1}
        file_values = {"db": {"port": 2}}
        cfg = load_config(defaults, file_values, {"APP_N": "5"})
        self.assertEqual(defaults, {"db": {"host": "a"}, "n": 1})
        self.assertEqual(file_values, {"db": {"port": 2}})
        cfg["db"]["host"] = "changed"
        self.assertEqual(defaults["db"]["host"], "a")

    def test_custom_prefix_and_none_env(self):
        cfg = load_config({"a": 1}, env={"MY_A": "3", "APP_A": "9"}, prefix="MY_")
        self.assertEqual(cfg["a"], 3)
        self.assertEqual(load_config({"a": 1}, {"a": 2}, None), {"a": 2})

    def test_env_key_lowercased_with_underscores(self):
        cfg = load_config({"db_host": "x"}, env={"APP_DB_HOST": "y"})
        self.assertEqual(cfg["db_host"], "y")


if __name__ == "__main__":
    unittest.main()
