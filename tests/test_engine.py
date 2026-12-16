"""Engine tests: task loading, command rendering, oracle/nop trials, reporting.

Run from the repo root:
    uv run python -m unittest discover -s tests -v

Docker integration test is opt-in (builds a real image):
    ASSAY_DOCKER_TEST=1 uv run python -m unittest tests.test_engine.TestDockerTrial -v
"""

import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from assay.agents import render_command  # noqa: E402
from assay.models import Target  # noqa: E402
from assay.parity import compare_rewards, harbor_rewards  # noqa: E402
from assay.report import summarize, write_report  # noqa: E402
from assay.runner import docker_exec_args, docker_run_args, parse_agent_usage, run_matrix, run_trial  # noqa: E402
from assay.tasks import discover_suite  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SUITE = ROOT / "suites" / "smoke"


class TestTaskLoading(unittest.TestCase):
    def test_metadata_and_timeouts(self):
        tasks = {t.task_id: t for t in discover_suite(SUITE)}
        bugfix = tasks["fix-off-by-one"]
        self.assertEqual(bugfix.category, "bugfix")
        self.assertEqual(bugfix.difficulty, "easy")
        self.assertIn("python", bugfix.tags)
        self.assertEqual(bugfix.agent_timeout_sec, 300)
        self.assertEqual(bugfix.verifier_timeout_sec, 120)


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

    def test_run_matrix_emits_started_and_completed_progress(self):
        events = []
        with tempfile.TemporaryDirectory() as tmp:
            group = run_matrix(
                [self.tasks["fix-off-by-one"]],
                [Target(name="oracle", agent="oracle"), Target(name="nop", agent="nop")],
                suite_name="smoke", runs_root=Path(tmp), jobs=1,
                on_progress=events.append,
            )
            self.assertTrue((group / "manifest.json").is_file())
        started = [e for e in events if e["event"] == "started"]
        completed = [e for e in events if e["event"] == "completed"]
        self.assertEqual(len(started), 2)
        self.assertEqual([e["done"] for e in completed], [1, 2])
        self.assertTrue(all(e["total"] == 2 for e in events))
        self.assertEqual({e["target"] for e in completed}, {"oracle", "nop"})
        self.assertEqual(sorted(e["reward"] for e in completed), [0.0, 1.0])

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


class TestUsageParsing(unittest.TestCase):
    def test_opencode_step_finish_tokens_summed(self):
        lines = [
            '{"type":"text","part":{"type":"text","text":"hi"}}',
            '{"type":"step_finish","part":{"type":"step-finish","cost":0.5,'
            '"tokens":{"input":100,"output":10,"reasoning":3,'
            '"cache":{"read":40,"write":2}}}}',
            'not json at all',
            '{"type":"step_finish","part":{"type":"step-finish","cost":0.25,'
            '"tokens":{"input":50,"output":5,"reasoning":0,'
            '"cache":{"read":0,"write":0}}}}',
        ]
        usage = parse_agent_usage("opencode", ("\n".join(lines)).encode())
        self.assertEqual(usage, {
            "input_tokens": 150, "output_tokens": 15, "reasoning_tokens": 3,
            "cache_read_tokens": 40, "cache_write_tokens": 2,
            "cost_usd": 0.75, "steps": 2,
        })

    def test_non_opencode_and_empty_stream_return_none(self):
        self.assertIsNone(parse_agent_usage("claude-code", b'{"tokens": {}}'))
        self.assertIsNone(parse_agent_usage("opencode", b""))
        self.assertIsNone(parse_agent_usage("opencode", b'{"type":"text"}'))

    def test_summary_aggregates_usage_over_reported_trials_only(self):
        def result(reward, usage):
            return {"target": "t", "agent": "opencode", "model": "m",
                    "task_id": "task-one", "reward": reward, "status": "completed",
                    "failure_kind": "" if reward else "reward_zero",
                    "agent_duration_sec": 1.0, "usage": usage}
        priced = {"input_tokens": 10, "output_tokens": 2, "reasoning_tokens": 1,
                  "cache_read_tokens": 3, "cache_write_tokens": 0,
                  "cost_usd": 0.1, "steps": 2}
        summary = summarize([result(1.0, priced), result(0.0, None)])
        cell = summary["cells"][0]
        self.assertEqual(cell["usage"]["input_tokens"], 10)
        self.assertEqual(cell["usage"]["cost_usd"], 0.1)
        self.assertEqual(cell["usage"]["trials"], 1)
        self.assertEqual(cell["trials"], 2)


class TestDockerArgs(unittest.TestCase):
    def test_run_args_mount_workspace_only(self):
        args = docker_run_args("assay-x-1", "assay/task:v1", ["/tmp/ws:/app"])
        self.assertEqual(args[:5], ["docker", "run", "-d", "--name", "assay-x-1"])
        self.assertIn("/tmp/ws:/app", args)
        self.assertEqual(args[-2:], ["sleep", "infinity"])
        # Tests and solution must NOT be mounted while the agent works.
        self.assertFalse(any("/tests" in a or "/solution" in a for a in args))

    def test_exec_args_wrap_timeout_and_env(self):
        args = docker_exec_args("assay-x-1", ["opencode", "run", "hi"],
                                timeout_sec=90, env={"WORKSPACE": "/app"})
        self.assertEqual(args[:2], ["docker", "exec"])
        self.assertIn("WORKSPACE=/app", args)
        idx = args.index("timeout")
        self.assertEqual(args[idx + 1], "90s")
        self.assertEqual(args[idx + 2:], ["opencode", "run", "hi"])


class TestCoreSuite(unittest.TestCase):
    def setUp(self):
        self.tasks = {t.task_id: t for t in discover_suite(ROOT / "suites" / "core")}

    def test_core_shape(self):
        self.assertEqual(
            sorted(self.tasks),
            ["csv-sales-summary", "fix-inventory-reservation",
             "harden-config-loader", "normalize-user-records"],
        )
        for task in self.tasks.values():
            self.assertEqual(task.difficulty, "medium")
            self.assertEqual(task.agent_timeout_sec, 600)

    def test_oracle_passes_and_nop_fails_every_core_task(self):
        with tempfile.TemporaryDirectory() as tmp:
            for tid, task in self.tasks.items():
                oracle = run_trial(task, Target(name="oracle", agent="oracle"),
                                   Path(tmp) / f"{tid}-oracle", 1)
                nop = run_trial(task, Target(name="nop", agent="nop"),
                                Path(tmp) / f"{tid}-nop", 1)
                self.assertEqual(oracle["reward"], 1.0, f"{tid}: oracle must pass")
                self.assertEqual(nop["reward"], 0.0, f"{tid}: nop must fail")


class TestParityParsing(unittest.TestCase):
    def test_harbor_rewards_strips_org_and_flags_exceptions(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp)
            cases = {
                "t1__abc": {"task_name": "assay/task-one",
                            "verifier_result": {"rewards": {"reward": 1.0}},
                            "exception_info": None},
                "t2__def": {"task_name": "assay/task-two",
                            "verifier_result": {"rewards": {"reward": 0.0}},
                            "exception_info": None},
                "t3__ghi": {"task_name": "assay/task-three",
                            "verifier_result": None,
                            "exception_info": {"exception_type": "TimeoutError"}},
            }
            for trial, payload in cases.items():
                trial_dir = job / trial
                trial_dir.mkdir()
                (trial_dir / "result.json").write_text(json.dumps(payload))
            self.assertEqual(
                harbor_rewards(job),
                {"task-one": 1.0, "task-two": 0.0, "task-three": "error:TimeoutError"},
            )

    def test_compare_rewards_flags_mismatch(self):
        rows = compare_rewards(
            {"task-one": {"oracle": 1.0, "nop": 0.0}},
            {"oracle": {"task-one": 1.0}, "nop": {"task-one": 1.0}},
        )
        self.assertEqual([r["match"] for r in rows], [True, False])


@unittest.skipUnless(os.environ.get("ASSAY_DOCKER_TEST") == "1", "ASSAY_DOCKER_TEST=1 not set")
@unittest.skipUnless(shutil.which("docker"), "docker CLI not on PATH")
class TestDockerTrial(unittest.TestCase):
    def test_oracle_passes_in_docker(self):
        # Trial dir under ROOT (home tree): Colima/Docker Desktop bind-mount
        # the home directory, /tmp may be outside the mount namespace.
        tasks = {t.task_id: t for t in discover_suite(SUITE)}
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            target = Target(name="oracle", agent="oracle", sandbox="docker")
            result = run_trial(tasks["scope-report"], target, Path(tmp) / "one", 1)
            self.assertEqual(result["status"], "completed", result.get("error"))
            self.assertEqual(result["reward"], 1.0)
            self.assertIn("REPORT.md", result["added_files"])


if __name__ == "__main__":
    unittest.main()
