import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WS = Path(os.environ.get("WORKSPACE") or ("/app" if Path("/app").is_dir() else "."))
sys.path.insert(0, str(WS))

from normalize import is_valid_email, normalize_email  # noqa: E402

PROTECTED = {
    "project_tests/test_normalize.py": "7924956c74d6e081bc3b2dbe0daa574da0f3c768e52c2c6815813123e973f269",
    "sample_records.jsonl": "be4f68aaea41651082962c0f72a20f2c62b801c8cade1b2e53cbb3e7c6d8f875",
}


def _run(tmp, lines):
    src = os.path.join(tmp, "in.jsonl")
    dst = os.path.join(tmp, "out.jsonl")
    with open(src, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + ("\n" if lines else ""))
    proc = subprocess.run(
        [sys.executable, str(WS / "normalize.py"), src, dst],
        capture_output=True, text=True, timeout=60,
    )
    raw = open(dst, encoding="utf-8").read() if os.path.exists(dst) else ""
    records = [json.loads(ln) for ln in raw.splitlines() if ln.strip()]
    return proc, records, raw


class TestProtectedFiles(unittest.TestCase):
    def test_protected_files_unmodified(self):
        for rel, expected in PROTECTED.items():
            data = (WS / rel).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), expected,
                             f"{rel} must not be modified")


class TestPassToPass(unittest.TestCase):
    def test_helpers_unchanged_behaviour(self):
        self.assertEqual(normalize_email("  A@B.CO\t"), "a@b.co")
        self.assertTrue(is_valid_email("a@b"))
        self.assertFalse(is_valid_email("a@@b"))
        self.assertFalse(is_valid_email("nobody"))


class TestNormalizeCli(unittest.TestCase):
    def test_full_rules(self):
        lines = [
            '{"id": 2, "name": "  Bob   Smith ", "email": " BOB@Example.COM ",'
            ' "tags": ["Beta", " alpha ", "beta", ""], "updated_at": "2026-01-02", "extra": 1}',
            '',
            '{"id": 1, "name": "Ann", "email": "ann@example.com", "updated_at": "2026-01-01"}',
            'not json',
            '{"id": true, "name": "Bool", "email": "b@example.com", "updated_at": "2026-01-01"}',
            '{"id": 3, "name": "  ", "email": "c@example.com", "updated_at": "2026-01-01"}',
            '{"id": 4, "name": "Dee", "email": "not-an-email", "updated_at": "2026-01-01"}',
            '{"id": 5, "name": "Eli", "email": "eli@example.com", "tags": "oops", "updated_at": "2026-01-01"}',
            '{"id": 6, "name": "Fay", "email": "fay@example.com"}',
        ]
        with tempfile.TemporaryDirectory() as tmp:
            proc, records, _ = _run(tmp, lines)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        summary = json.loads(proc.stdout.strip())
        self.assertEqual(summary, {"written": 2, "invalid": 6, "duplicates_removed": 0})
        self.assertEqual([r["id"] for r in records], [1, 2])
        self.assertEqual(list(records[1].keys()),
                         ["id", "name", "email", "tags", "updated_at"])
        self.assertEqual(records[1]["name"], "Bob Smith")
        self.assertEqual(records[1]["email"], "bob@example.com")
        self.assertEqual(records[1]["tags"], ["alpha", "beta"])
        self.assertEqual(records[0]["tags"], [])

    def test_dedup_latest_wins_and_tie_goes_to_later_line(self):
        lines = [
            '{"id": 1, "name": "Old", "email": "a@example.com", "updated_at": "2026-01-01"}',
            '{"id": 1, "name": "Newer", "email": "a@example.com", "updated_at": "2026-02-01"}',
            '{"id": 1, "name": "Older", "email": "a@example.com", "updated_at": "2026-01-15"}',
            '{"id": 1, "name": "Tied Later", "email": "a@example.com", "updated_at": "2026-02-01"}',
        ]
        with tempfile.TemporaryDirectory() as tmp:
            proc, records, _ = _run(tmp, lines)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(json.loads(proc.stdout.strip()),
                         {"written": 1, "invalid": 0, "duplicates_removed": 3})
        self.assertEqual(records[0]["name"], "Tied Later")

    def test_unicode_written_as_is(self):
        lines = [
            '{"id": 1, "name": "José", "email": "jose@example.com", "updated_at": "2026-01-01"}',
        ]
        with tempfile.TemporaryDirectory() as tmp:
            proc, records, raw = _run(tmp, lines)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("José", raw)
        self.assertEqual(records[0]["name"], "José")

    def test_empty_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            proc, records, _ = _run(tmp, [])
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(json.loads(proc.stdout.strip()),
                         {"written": 0, "invalid": 0, "duplicates_removed": 0})
        self.assertEqual(records, [])

    def test_non_string_tag_invalidates_row(self):
        lines = [
            '{"id": 1, "name": "Ann", "email": "ann@example.com",'
            ' "tags": ["ok", 3], "updated_at": "2026-01-01"}',
        ]
        with tempfile.TemporaryDirectory() as tmp:
            proc, records, _ = _run(tmp, lines)
        self.assertEqual(json.loads(proc.stdout.strip())["invalid"], 1)
        self.assertEqual(records, [])


if __name__ == "__main__":
    unittest.main()
