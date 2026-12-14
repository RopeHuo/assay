"""Engine tests: parser, command rendering, oracle/nop trials, reporting.

Run from the repo root:
    python3 -m unittest discover -s tests -v
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from assay.agents import render_command  # noqa: E402
from assay.models import Target  # noqa: E402
from assay.report import write_report  # noqa: E402
from assay.runner import run_trial  # noqa: E402
from assay.tasks import discover_suite  # noqa: E402
from assay.tomlmini import parse  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SUITE = ROOT / "suites" / "smoke"


class TestTomlMini(unittest.TestCase):
    def test_sections_and_values(self):
        parsed = parse('[metadata]\nid = "x"\nn = 3\ntags = ["a", "b"]\n[agent]\ntimeout_sec = 60\n')
        self.assertEqual(parsed["metadata"]["id"], "x")
        self.assertEqual(parsed["metadata"]["n"], 3)
        self.assertEqual(parsed["metadata"]["tags"], ["a", "b"])
        self.assertEqual(parsed["agent"]["timeout_sec"], 60)


class TestRender(unittest.TestCase):
    def test_model_dropped_with_flag_when_empty(self):
        argv = render_command(["opencode", "run", "--model", "{model}", "{prompt}"],
                              model="", prompt="hi", workspace=Path("."), task_dir=Path("."))
        self.assertEqual(argv, ["opencode", "run", "hi"])

    def test_model_substituted(self):
        argv = render_command(["opencode", "run", "--model", "{model}", "{prompt}"],
                              model="p/m", prompt="hi", workspace=Path("."), task_dir=Path("."))
        self.assertEqual(argv, ["opencode", "run", "--model", "p/m", "hi"])


class TestTrials(unittest.TestCase):
    def setUp(self):
        self.tasks = {t.task_id: t for t in discover_suite(SUITE)}

    def test_suite_shape(self):
        self.assertEqual(sorted(self.tasks), ["add-slugify", "fix-off-by-one", "scope-report"])

    def test_oracle_passes_and_nop_fails_every_task(self):
        # The validity contract of the whole suite. If a task breaks, fix
        # the task — never lower the requirement to make an agent look good.
        with tempfile.TemporaryDirectory() as tmp:
            for tid, task in self.tasks.items():
                oracle = run_trial(task, Target(name="oracle", agent="oracle"),
                                   Path(tmp) / f"{tid}-oracle", 1)
                nop = run_trial(task, Target(name="nop", agent="nop"),
                                Path(tmp) / f"{tid}-nop", 1)
                self.assertEqual(oracle["reward"], 1.0, f"{tid}: oracle must pass")
                self.assertEqual(nop["reward"], 0.0, f"{tid}: nop must fail")

    def test_evidence_files_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            trial = Path(tmp) / "one"
            result = run_trial(self.tasks["fix-off-by-one"],
                               Target(name="oracle", agent="oracle"), trial, 1)
            self.assertEqual(result["status"], "completed")
            for name in ("result.json", "trajectory.json", "diff.patch",
                         "stdout.txt", "verifier-stdout.txt", "reward.txt"):
                self.assertTrue((trial / name).is_file(), name)
            self.assertIn("src/calc.py", result["changed_files"])

    def test_missing_binary_is_error_not_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Target(name="ghost", agent="cli",
                            command=["assay-binary-that-does-not-exist-xyz", "{prompt}"])
            result = run_trial(self.tasks["scope-report"], target, Path(tmp) / "t", 1)
            self.assertEqual(result["status"], "error")
            self.assertEqual(result["failure_kind"], "agent_missing")

    def test_report_matrix(self):
        with tempfile.TemporaryDirectory() as tmp:
            group = Path(tmp)
            (group / "manifest.json").write_text(json.dumps(
                {"tasks": ["fix-off-by-one", "scope-report"]}), encoding="utf-8")
            for tid in ("fix-off-by-one", "scope-report"):
                run_trial(self.tasks[tid], Target(name="oracle", agent="oracle"),
                          group / f"{tid}__oracle", 1)
                run_trial(self.tasks[tid], Target(name="nop", agent="nop"),
                          group / f"{tid}__nop", 1)
            summary = write_report(group)
            self.assertEqual(summary["trials"], 4)
            self.assertEqual(summary["suspect_tasks"], [])
            md = (group / "summary.md").read_text(encoding="utf-8")
            self.assertIn("fix-off-by-one", md)
            self.assertTrue((group / "summary.html").is_file())


if __name__ == "__main__":
    unittest.main()
