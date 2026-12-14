import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.environ.get("WORKSPACE", "."), "src"))

from calc import page_count  # noqa: E402


class TestPageCount(unittest.TestCase):
    def test_zero_items(self):
        self.assertEqual(page_count(0, 10), 0)

    def test_exact_multiples(self):
        self.assertEqual(page_count(10, 10), 1)
        self.assertEqual(page_count(20, 10), 2)
        self.assertEqual(page_count(100, 25), 4)

    def test_remainders_round_up(self):
        self.assertEqual(page_count(1, 10), 1)
        self.assertEqual(page_count(11, 10), 2)
        self.assertEqual(page_count(19, 10), 2)
        self.assertEqual(page_count(21, 10), 3)


if __name__ == "__main__":
    unittest.main()
