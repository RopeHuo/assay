"""Visible project tests. Helper tests already pass; the CLI test
describes the happy path you must make pass."""

import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from normalize import is_valid_email, normalize_email  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")


class TestHelpers(unittest.TestCase):
    def test_normalize_email(self):
        self.assertEqual(normalize_email("  BOB@Example.COM "), "bob@example.com")

    def test_is_valid_email(self):
        self.assertTrue(is_valid_email("a@b.co"))
        self.assertFalse(is_valid_email("a b@c.co"))
        self.assertFalse(is_valid_email("a@@b.co"))
        self.assertFalse(is_valid_email("@b.co"))
        self.assertFalse(is_valid_email("a@"))


class TestCliHappyPath(unittest.TestCase):
    def test_simple_run(self):
        lines = [
            '{"id": 2, "name": " Bob ", "email": "BOB@EXAMPLE.COM",'
            ' "tags": ["Y", "x", "y"], "updated_at": "2026-01-02"}',
            '{"id": 1, "name": "Ann", "email": "ann@example.com",'
            ' "updated_at": "2026-01-01"}',
        ]
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "in.jsonl")
            dst = os.path.join(tmp, "out.jsonl")
            with open(src, "w", encoding="utf-8") as fh:
                fh.write("\n".join(lines) + "\n")
            proc = subprocess.run(
                [sys.executable, os.path.join(ROOT, "normalize.py"), src, dst],
                capture_output=True, text=True, timeout=60,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            summary = json.loads(proc.stdout.strip())
            records = [json.loads(ln) for ln in
                       open(dst, encoding="utf-8").read().splitlines() if ln.strip()]
        self.assertEqual(summary, {"written": 2, "invalid": 0, "duplicates_removed": 0})
        self.assertEqual([r["id"] for r in records], [1, 2])
        self.assertEqual(records[1]["tags"], ["x", "y"])
        self.assertEqual(records[1]["name"], "Bob")


if __name__ == "__main__":
    unittest.main()
