"""Trial runner: one attempt of one target on one task, with evidence.

A trial:
  1. copies task/environment/ into an isolated workspace under runs/
  2. snapshots file hashes (for the diff evidence)
  3. spawns the agent with the instruction as prompt, cwd=workspace,
     timeout from task.toml (target may override)
  4. ALWAYS verifies the final workspace state via tests/test.sh —
     outcome-driven grading: a timed-out agent may still have passed,
     and a confident exit-0 agent may have produced nothing.
     (agent_missing is the exception: nothing ran, nothing to verify.)
  5. writes result.json, trajectory.json, diff.patch, raw stdout/stderr

Failure taxonomy (failure_kind):
  agent_missing     executable not found — harness/infra error, not a fail
  agent_timeout     agent exceeded its timeout (still verified)
  agent_exit_nonzero agent exited non-zero (still verified)
  verifier_timeout  tests/test.sh exceeded its timeout, reward forced 0
  reward_zero       ran fine, verifier awarded 0
  infra_error       assay itself raised; distinguished from model failure

Local directory isolation is the spike mode. Harbor's Docker-per-trial
isolation (same task format) is phase 2 — see docs/roadmap.md.
"""

from __future__ import annotations

import difflib
import hashlib
import json
import os
import shutil
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from assay import agents as agents_mod
from assay.models import Target, Task

OUTPUT_CAP = 512 * 1024  # bytes kept head+tail per stream file
TEXT_FILE_CAP = 200 * 1024


def _now_group(suite_name: str) -> str:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return f"{stamp}-{suite_name}"


def _truncate(data: bytes) -> bytes:
    if len(data) <= OUTPUT_CAP:
        return data
    half = OUTPUT_CAP // 2
    return data[:half] + b"\n... [truncated by assay] ...\n" + data[-half:]


def _snapshot(root: Path) -> dict:
    hashes = {}
    for path in sorted(root.rglob("*")):
        if path.is_file() and ".git" not in path.parts:
            rel = str(path.relative_to(root))
            hashes[rel] = hashlib.sha256(path.read_bytes()).hexdigest()
    return hashes


def _diff_patch(before: dict, after_root: Path, before_root: Path) -> tuple:
    after = _snapshot(after_root)
    changed = sorted(k for k in before.keys() & after.keys() if before[k] != after[k])
    added = sorted(after.keys() - before.keys())
    removed = sorted(before.keys() - after.keys())
    chunks = []
    total = 0
    for rel in changed:
        old_p, new_p = before_root / rel, after_root / rel
        if old_p.stat().st_size > TEXT_FILE_CAP or new_p.stat().st_size > TEXT_FILE_CAP:
            chunks.append(f"--- {rel} (binary or too large, diff skipped)\n")
            continue
        old_lines = old_p.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True)
        new_lines = new_p.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True)
        chunk = "".join(difflib.unified_diff(old_lines, new_lines, fromfile=f"a/{rel}", tofile=f"b/{rel}"))
        total += len(chunk)
        if total > OUTPUT_CAP:
            chunks.append("... [diff truncated by assay] ...\n")
            break
        chunks.append(chunk)
    for rel in added:
        chunks.append(f"--- /dev/null +++ b/{rel} (added)\n")
    for rel in removed:
        chunks.append(f"--- a/{rel} +++ /dev/null (removed)\n")
    return "".join(chunks), {"changed": changed, "added": added, "removed": removed}


def _spawn(argv: list, *, cwd: Path, env: dict, timeout_sec: float) -> dict:
    started = time.monotonic()
    try:
        proc = subprocess.run(argv, cwd=str(cwd), env=env, timeout=timeout_sec,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return {"exit_code": proc.returncode, "stdout": proc.stdout,
                "stderr": proc.stderr, "duration_sec": round(time.monotonic() - started, 3),
                "timed_out": False, "missing": False}
    except subprocess.TimeoutExpired as exc:
        return {"exit_code": None, "stdout": exc.stdout or b"", "stderr": exc.stderr or b"",
                "duration_sec": round(time.monotonic() - started, 3),
                "timed_out": True, "missing": False}
    except FileNotFoundError:
        return {"exit_code": None, "stdout": b"", "stderr": b"",
                "duration_sec": round(time.monotonic() - started, 3),
                "timed_out": False, "missing": True}


def _parse_reward(reward_file: Path, verifier_exit: int | None) -> float:
    if reward_file.is_file():
        text = reward_file.read_text(encoding="utf-8", errors="replace").strip()
        try:
            return float(text)
        except ValueError:
            try:
                return float(json.loads(text).get("reward", 0))
            except (ValueError, AttributeError):
                pass
    return 1.0 if verifier_exit == 0 else 0.0


def run_trial(task: Task, target: Target, trial_dir: Path, attempt: int) -> dict:
    # Absolute paths everywhere below: env vars like WORKSPACE are consumed
    # by subprocesses whose cwd is already the workspace, so relative
    # paths would be resolved twice and silently break verification.
    trial_dir = trial_dir.resolve()
    trial_dir.mkdir(parents=True, exist_ok=True)
    workspace = trial_dir / "workspace"
    shutil.copytree(task.environment_dir, workspace)

    result: dict = {
        "schema": "assay-result/0.1",
        "task_id": task.task_id,
        "category": task.category,
        "agent": target.agent,
        "target": target.name,
        "model": target.model,
        "attempt": attempt,
        "started_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "status": "error",
        "reward": 0.0,
        "failure_kind": "infra_error",
        "agent_exit_code": None,
        "agent_timed_out": False,
        "agent_duration_sec": None,
        "verifier_duration_sec": None,
        "changed_files": [],
        "added_files": [],
        "removed_files": [],
    }
    try:
        before = _snapshot(workspace)
        env = dict(os.environ)
        env.update({k: str(v) for k, v in target.env.items()})
        env["WORKSPACE"] = str(workspace)

        argv = agents_mod.command_for(target, prompt=task.instruction,
                                      workspace=workspace, task_dir=task.root)
        if argv is None:
            argv = agents_mod.builtin_argv(target, task.solve_script)
        timeout = target.timeout_sec if target.timeout_sec is not None else task.agent_timeout_sec
        run = _spawn(argv, cwd=workspace, env=env, timeout_sec=timeout)
        (trial_dir / "stdout.txt").write_bytes(_truncate(run["stdout"]))
        (trial_dir / "stderr.txt").write_bytes(_truncate(run["stderr"]))
        result.update({
            "agent_exit_code": run["exit_code"],
            "agent_timed_out": run["timed_out"],
            "agent_duration_sec": run["duration_sec"],
            "command": argv,
        })

        if run["missing"]:
            result["failure_kind"] = "agent_missing"
            result["error"] = f"executable not found: {argv[0]}"
        else:
            # Verify final state no matter how the agent exited.
            reward_file = trial_dir / "reward.txt"
            v_env = dict(env)
            v_env.update({
                "TASK_DIR": str(task.root),
                "TASK_TESTS": str(task.tests_dir),
                "REWARD_FILE": str(reward_file),
            })
            v_run = _spawn(["/bin/sh", str(task.tests_dir / "test.sh")],
                           cwd=workspace, env=v_env, timeout_sec=task.verifier_timeout_sec)
            (trial_dir / "verifier-stdout.txt").write_bytes(_truncate(v_run["stdout"]))
            (trial_dir / "verifier-stderr.txt").write_bytes(_truncate(v_run["stderr"]))
            result["verifier_duration_sec"] = v_run["duration_sec"]

            if v_run["missing"] or v_run["timed_out"]:
                result["failure_kind"] = "verifier_timeout" if v_run["timed_out"] else "infra_error"
                result["reward"] = 0.0
            else:
                result["reward"] = _parse_reward(reward_file, v_run["exit_code"])
                if run["timed_out"]:
                    result["failure_kind"] = "agent_timeout"
                elif run["exit_code"] not in (0, None):
                    result["failure_kind"] = "agent_exit_nonzero"
                elif result["reward"] == 0:
                    result["failure_kind"] = "reward_zero"
                else:
                    result["failure_kind"] = ""
            result["status"] = "completed"

        patch, delta = _diff_patch(before, workspace, task.environment_dir)
        (trial_dir / "diff.patch").write_text(patch, encoding="utf-8")
        result["changed_files"] = delta["changed"]
        result["added_files"] = delta["added"]
        result["removed_files"] = delta["removed"]
    except Exception as exc:  # keep the matrix alive; label, don't hide
        result["error"] = f"{type(exc).__name__}: {exc}"

    # Minimal trajectory export (assay format, not full ATIF v2 yet):
    # user instruction + raw agent stream, honest about granularity.
    # Phase 2 parses each harness's native event stream into ATIF steps.
    stdout_text = (trial_dir / "stdout.txt").read_text(encoding="utf-8", errors="replace") \
        if (trial_dir / "stdout.txt").is_file() else ""
    trajectory = {
        "schema_version": "assay-trajectory/0.1",
        "task_id": task.task_id,
        "agent": target.agent,
        "model": target.model,
        "steps": [
            {"source": "user", "message": task.instruction},
            {"source": "agent", "message": stdout_text[-OUTPUT_CAP:] if stdout_text else ""},
        ],
        "final_metrics": {
            "duration_sec": result["agent_duration_sec"],
            "agent_exit_code": result["agent_exit_code"],
            "reward": result["reward"],
        },
    }
    (trial_dir / "trajectory.json").write_text(
        json.dumps(trajectory, ensure_ascii=False, indent=2), encoding="utf-8")
    (trial_dir / "result.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def run_matrix(tasks: list, targets: list, *, suite_name: str, runs_root: Path,
               n_attempts: int = 1, jobs: int = 1, group_name: str | None = None) -> Path:
    group_dir = runs_root / (group_name or _now_group(suite_name))
    group_dir.mkdir(parents=True, exist_ok=True)
    jobs_list = [
        (task, target, attempt)
        for task in tasks for target in targets for attempt in range(1, n_attempts + 1)
    ]

    def _one(job):
        task, target, attempt = job
        label = f"{task.task_id}__{target.name}".replace("/", "-")
        suffix = f"#{attempt}" if n_attempts > 1 else ""
        return run_trial(task, target, group_dir / f"{label}{suffix}", attempt)

    if jobs > 1 and len(jobs_list) > 1:
        with ThreadPoolExecutor(max_workers=jobs) as pool:
            results = list(pool.map(_one, jobs_list))
    else:
        results = [_one(job) for job in jobs_list]
    (group_dir / "manifest.json").write_text(json.dumps({
        "schema": "assay-group/0.1",
        "suite": suite_name,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "tasks": [t.task_id for t in tasks],
        "targets": [{"name": t.name, "agent": t.agent, "model": t.model} for t in targets],
        "n_attempts": n_attempts,
        "jobs": jobs,
        "trials": len(results),
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    return group_dir
