import hashlib
import os
import sys
import unittest
from pathlib import Path

WS = Path(os.environ.get("WORKSPACE") or ("/app" if Path("/app").is_dir() else "."))
sys.path.insert(0, str(WS))

from inventory import Inventory, reserve_order  # noqa: E402

PROTECTED = {
    "project_tests/test_store.py": "c318c7bf68fab7ce7e821aad50cea86340208734abb10ac021704a8db5acb013",
    "inventory/store.py": "30a1e18c8a4a3efabe1d061318c12d87f4e8708f7b4c84f41a7df62a1bbcfa33",
    "inventory/__init__.py": "79709b67efe6aabc0e16982b0f6346b0bf0ff2dd58d8a369d9489aaa630c4c40",
}


class TestProtectedFiles(unittest.TestCase):
    def test_protected_files_unmodified(self):
        for rel, expected in PROTECTED.items():
            data = (WS / rel).read_bytes()
            self.assertEqual(
                hashlib.sha256(data).hexdigest(), expected,
                f"{rel} must not be modified",
            )


class TestPassToPass(unittest.TestCase):
    """Existing Inventory behaviour must be preserved."""

    def test_basics(self):
        inv = Inventory({"A": 5})
        self.assertEqual(inv.available("A"), 5)
        self.assertTrue(inv.reserve_one("A", 5))
        self.assertFalse(inv.reserve_one("A", 1))
        inv.release_one("A", 2)
        self.assertEqual(inv.available("A"), 2)


class TestReserveOrder(unittest.TestCase):
    def test_success_deducts_all_lines(self):
        inv = Inventory({"A": 5, "B": 3})
        self.assertTrue(reserve_order(inv, [("A", 2), ("B", 1)]))
        self.assertEqual(inv.snapshot(), {"A": 3, "B": 2})

    def test_duplicate_skus_are_aggregated(self):
        inv = Inventory({"A": 5})
        self.assertFalse(reserve_order(inv, [("A", 3), ("A", 3)]))
        self.assertEqual(inv.available("A"), 5)

    def test_duplicate_skus_exact_fit(self):
        inv = Inventory({"A": 5})
        self.assertTrue(reserve_order(inv, [("A", 2), ("A", 3)]))
        self.assertEqual(inv.available("A"), 0)

    def test_atomic_on_shortage(self):
        inv = Inventory({"A": 5, "B": 1})
        self.assertFalse(reserve_order(inv, [("A", 3), ("B", 2)]))
        self.assertEqual(inv.snapshot(), {"A": 5, "B": 1})

    def test_atomic_on_unknown_sku(self):
        inv = Inventory({"A": 5})
        self.assertFalse(reserve_order(inv, [("A", 1), ("Z", 1)]))
        self.assertEqual(inv.snapshot(), {"A": 5})

    def test_atomic_on_non_positive_quantity(self):
        inv = Inventory({"A": 5})
        self.assertFalse(reserve_order(inv, [("A", 2), ("A", 0)]))
        self.assertFalse(reserve_order(inv, [("A", -1)]))
        self.assertEqual(inv.snapshot(), {"A": 5})

    def test_empty_order(self):
        inv = Inventory({"A": 5})
        self.assertTrue(reserve_order(inv, []))
        self.assertEqual(inv.snapshot(), {"A": 5})


if __name__ == "__main__":
    unittest.main()
