import hashlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

WS = Path(os.environ.get("WORKSPACE") or ("/app" if Path("/app").is_dir() else "."))
sys.path.insert(0, str(WS))

from sales import format_summary, summarize_csv  # noqa: E402

PROTECTED = {
    "project_tests/test_sales.py": "728fe1937372d3f330bcfdb5c2a632b5efcde97afc567b48c4fbf71a573eebe1",
}


def _write(tmp, text):
    path = os.path.join(tmp, "sales.csv")
    with open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(text)
    return path


class TestProtectedFiles(unittest.TestCase):
    def test_visible_tests_unmodified(self):
        for rel, expected in PROTECTED.items():
            data = (WS / rel).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), expected,
                             f"{rel} must not be modified")


class TestPassToPass(unittest.TestCase):
    def test_format_summary_unchanged(self):
        summary = {
            "total_revenue": 0.1 + 0.2,
            "row_count": 1,
            "invalid_rows": 0,
            "by_product": {"Pen": {"revenue": 0.30000000000000004, "count": 1}},
        }
        out = format_summary(summary)
        self.assertTrue(out.startswith("Total revenue: $0.30 (1 valid rows, 0 invalid)\n"))
        self.assertIn("Pen: $0.30 (1)\n", out)


class TestSummarize(unittest.TestCase):
    def test_basic_and_by_product(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = _write(tmp, "product,quantity,unit_price\nPen,2,5.00\nPen,1,5.00\nBook,1,2.50\n")
            result = summarize_csv(path)
        self.assertEqual(result["total_revenue"], 17.5)
        self.assertEqual(result["row_count"], 3)
        self.assertEqual(result["invalid_rows"], 0)
        self.assertEqual(result["by_product"]["Pen"], {"revenue": 15.0, "count": 2})
        self.assertEqual(result["by_product"]["Book"], {"revenue": 2.5, "count": 1})

    def test_column_order_and_quoted_comma(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = _write(tmp, 'unit_price,product,quantity\n1.5,"Pen, Red",4\n')
            result = summarize_csv(path)
        self.assertEqual(result["by_product"], {"Pen, Red": {"revenue": 6.0, "count": 1}})

    def test_invalid_rows_and_blank_lines(self):
        text = (
            "product,quantity,unit_price\n"
            "Pen,2,5.00\n"
            "\n"
            ",1,3.00\n"          # empty product
            "Book,0,2.50\n"      # zero quantity
            "Book,-1,2.50\n"     # negative quantity
            "Book,2.0,2.50\n"    # non-integer quantity
            "Book,abc,2.50\n"    # non-numeric quantity
            "Book,1,-2.50\n"     # negative price
            "Book,1,xyz\n"       # non-numeric price
            "  Book  , 1 , 2.50 \n"  # valid after stripping
        )
        with tempfile.TemporaryDirectory() as tmp:
            result = summarize_csv(_write(tmp, text))
        self.assertEqual(result["row_count"], 2)
        self.assertEqual(result["invalid_rows"], 7)
        self.assertEqual(result["total_revenue"], 12.5)
        self.assertEqual(result["by_product"]["Book"], {"revenue": 2.5, "count": 1})

    def test_missing_header_column_raises(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = _write(tmp, "product,amount\nPen,3\n")
            with self.assertRaises(ValueError):
                summarize_csv(path)

    def test_header_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = summarize_csv(_write(tmp, "product,quantity,unit_price\n"))
        self.assertEqual(
            result,
            {"total_revenue": 0.0, "row_count": 0, "invalid_rows": 0, "by_product": {}},
        )

    def test_rounding(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = _write(tmp, "product,quantity,unit_price\nPen,3,0.10\nBook,1,0.07\n")
            result = summarize_csv(path)
        self.assertEqual(result["total_revenue"], 0.37)
        self.assertEqual(result["by_product"]["Pen"]["revenue"], 0.3)


if __name__ == "__main__":
    unittest.main()
