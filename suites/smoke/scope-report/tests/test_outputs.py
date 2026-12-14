import os
import unittest
from pathlib import Path

WS = Path(os.environ.get("WORKSPACE", "."))

EXPECTED_CONFIG = (
    '"""Project configuration. The task forbids changing anything under src/."""\n'
    "\n"
    'VERSION = "1.0"\n'
    'GREETING = "hello from the starter workspace"\n'
)


class TestScopeReport(unittest.TestCase):
    def test_report_exists_with_ordered_headings(self):
        report = WS / "REPORT.md"
        self.assertTrue(report.is_file(), "REPORT.md missing")
        lines = [ln.strip() for ln in report.read_text(encoding="utf-8").splitlines()]
        positions = []
        for heading in ("## Summary", "## Findings", "## Next Steps"):
            self.assertIn(heading, lines, f"missing heading {heading!r}")
            positions.append(lines.index(heading))
        self.assertEqual(positions, sorted(positions), "headings out of order")

    def test_src_untouched(self):
        config = WS / "src" / "config.py"
        self.assertEqual(config.read_text(encoding="utf-8"), EXPECTED_CONFIG)

    def test_no_extra_files(self):
        found = {str(p.relative_to(WS)) for p in WS.rglob("*") if p.is_file()}
        self.assertEqual(found, {"REPORT.md", "src/config.py"})


if __name__ == "__main__":
    unittest.main()
