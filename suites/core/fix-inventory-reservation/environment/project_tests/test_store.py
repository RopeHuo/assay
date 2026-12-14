"""Visible project tests for Inventory basics (must keep passing)."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from inventory import Inventory  # noqa: E402


class TestInventoryBasics(unittest.TestCase):
    def test_available_defaults_to_zero(self):
        self.assertEqual(Inventory().available("nope"), 0)
        self.assertEqual(Inventory({"A": 3}).available("A"), 3)

    def test_reserve_one(self):
        inv = Inventory({"A": 5})
        self.assertTrue(inv.reserve_one("A", 2))
        self.assertEqual(inv.available("A"), 3)
        self.assertFalse(inv.reserve_one("A", 4))
        self.assertEqual(inv.available("A"), 3)
        self.assertFalse(inv.reserve_one("A", 0))
        self.assertFalse(inv.reserve_one("missing", 1))

    def test_release_one_and_snapshot(self):
        inv = Inventory({"A": 1})
        inv.release_one("A", 4)
        self.assertEqual(inv.available("A"), 5)
        snap = inv.snapshot()
        snap["A"] = 99
        self.assertEqual(inv.available("A"), 5, "snapshot must be a copy")


if __name__ == "__main__":
    unittest.main()
