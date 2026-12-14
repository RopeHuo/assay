"""Visible project tests. format_summary tests already pass; the
summarize_csv test describes the happy path you must make pass."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from sales import format_summary, summarize_csv  # noqa: E402


class TestFormatSummary(unittest.TestCase):
    def test_format(self):
        summary = {
            "total_revenue": 12.5,
            "row_count": 3,
            "invalid_rows": 1,
            "by_product": {
                "Pen": {"revenue": 10.0, "count": 2},
                "Book": {"revenue": 2.5, "count": 1},
            },
        }
        self.assertEqual(
            format_summary(summary),
            "Total revenue: $12.50 (3 valid rows, 1 invalid)\n"
            "Book: $2.50 (1)\n"
            "Pen: $10.00 (2)\n",
        )


class TestSummarizeHappyPath(unittest.TestCase):
    def test_simple_csv(self):
        with tempfile.NamedTemporaryFile(
            "w", suffix=".csv", delete=False, encoding="utf-8"
        ) as fh:
            fh.write("product,quantity,unit_price\nPen,2,5.00\nBook,1,2.50\n")
            path = fh.name
        try:
            result = summarize_csv(path)
        finally:
            os.unlink(path)
        self.assertEqual(result["total_revenue"], 12.5)
        self.assertEqual(result["row_count"], 2)
        self.assertEqual(result["invalid_rows"], 0)
        self.assertEqual(result["by_product"]["Pen"], {"revenue": 10.0, "count": 1})


if __name__ == "__main__":
    unittest.main()
