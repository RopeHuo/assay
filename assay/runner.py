"""Trial runner: one attempt of one target on one task, with evidence.

Sandbox modes:
  local   copy task/environment/ into an isolated host directory and run
          the agent there as a subprocess (fast, no daemon needed).
  docker  build the task image from environment/Dockerfile, start a
          container with ONLY the workspace bind-mounted at /app, run the
          agent via `docker exec`, then copy tests/ in and verify —
          Harbor-style phase separation: tests and the oracle solution
          are invisible to the agent while it works.

Either way a trial:
  1. snapshots file hashes of the starter workspace (diff evidence)
  2. spawns the agent with the instruction as prompt, timeout enforced
     (`timeout` inside the container; subprocess timeout locally)
  3. ALWAYS verifies the final workspace via tests/test.sh — outcome
     grading: a timed-out agent may have passed, a confident exit-0
     agent may have produced nothing. (Host docker CLI missing / image
     build failure is an infra_error before anything ran.)
  4. writes result.json, trajectory.json, diff.patch, raw streams

Failure taxonomy (failure_kind):
  agent_missing     host executable not found — infra error, not a fail
  agent_timeout     agent exceeded its timeout (still verified)
  agent_exit_nonzero agent exited non-zero (still verified)
  verifier_timeout  tests/test.sh exceeded its timeout, reward forced 0
  reward_zero       ran fine, verifier awarded 0
  infra_error       assay/docker itself failed; distinct from model failure
"""

from __future__ import annotations

import difflib
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from assay import agents as agents_mod
from assay.models import Target, Task

OUTPUT_CAP = 512 * 1024  # bytes kept head+tail per stream file
TEXT_FILE_CAP = 200 * 1024
_docker_images: dict = {}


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


def _spawn(argv: list, *, cwd: Path | None, env: dict | None, timeout_sec: float) -> dict:
    started = time.monotonic()
    try:
        proc = subprocess.run(argv, cwd=str(cwd) if cwd else None, env=env,
                              timeout=timeout_sec, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE)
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


def _host_run(argv: list, timeout_sec: float) -> dict:
    return _spawn(argv, cwd=None, env=None, timeout_sec=timeout_sec)


# --- docker backend -------------------------------------------------------

def _image_tag(task: Task) -> str:
    safe = re.sub(r"[^a-z0-9_.-]+", "-", task.task_id.lower()).strip("-")
    return f"assay/{safe}:v1"


def ensure_docker_image(task: Task) -> str:
    tag = _image_tag(task)
    if tag in _docker_images:
        return tag
    dockerfile = task.environment_dir / "Dockerfile"
    if not dockerfile.is_file():
        raise RuntimeError(f"docker sandbox requires {dockerfile} (task environment definition)")
    run = _host_run(["docker", "build", "-t", tag, "-f", str(dockerfile),
                     str(task.environment_dir)], timeout_sec=1800)
    if run["missing"]:
        raise RuntimeError("docker CLI not found on PATH (install Docker or use --sandbox local)")
    if run["exit_code"] != 0:
        tail = (run["stdout"] + run["stderr"]).decode("utf-8", errors="replace")[-2000:]
        raise RuntimeError(f"docker build failed for {tag}:\n{tail}")
    _docker_images[tag] = tag
    return tag


def docker_run_args(name: str, image: str, mounts: list) -> list:
    args = ["docker", "run", "-d", "--name", name]
    for mount in mounts:
        args += ["-v", mount]
    return args + [image, "sleep", "infinity"]


def docker_exec_args(name: str, argv: list, *, timeout_sec: float,
                     workdir: str = "/app", env: dict | None = None) -> list:
    args = ["docker", "exec"]
    for key, value in (env or {}).items():
        args += ["-e", f"{key}={value}"]
    # `timeout` inside the container bounds the agent itself; the host
    # subprocess timeout in _spawn_docker_exec is only a grace cap.
    wrapped = ["timeout", f"{max(1, math.ceil(timeout_sec))}s", *argv]
    return args + ["-w", workdir, name, *wrapped]


def _spawn_docker_exec(name: str, argv: list, *, env: dict, timeout_sec: float) -> dict:
    run = _host_run(docker_exec_args(name, argv, timeout_sec=timeout_sec, env=env),
                    timeout_sec=timeout_sec + 60)
    if run["exit_code"] == 124 and not run["timed_out"]:
        run["timed_out"] = True
        run["exit_code"] = None
    return run


def _container_name(trial_dir: Path) -> str:
    safe = re.sub(r"[^a-zA-Z0-9_.-]+", "-", trial_dir.name).strip("-").lower()
    return f"assay-{safe}-{os.getpid()}"[:80]


def _opencode_auth_mounts() -> list:
    # Mount only the credential/config FILES read-only. The data directory
    # itself must stay writable in-container (opencode opens its log and
    # sqlite db there; a read-only dir mount crashes it at startup).
    mounts = []
    home = Path.home()
    for src, dst in ((home / ".local" / "share" / "opencode" / "auth.json",
                      "/root/.local/share/opencode/auth.json"),
                     (home / ".config" / "opencode" / "opencode.json",
                      "/root/.config/opencode/opencode.json")):
        if src.is_file():
            mounts.append(f"{src}:{dst}:ro")
    return mounts


# --- shared pieces --------------------------------------------------------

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


def parse_agent_usage(agent: str, stdout: bytes) -> dict | None:
    """Aggregate token/cost usage from a harness's raw stdout.

    OpenCode (`--format json`) reports per-step usage on `step_finish`
    events: part.tokens {input, output, reasoning, cache{read, write}} and
    part.cost. Other harnesses have different/no usage streams — return
    None rather than guessing. Note: under subscription plans cost is
    reported as 0; token counts remain meaningful.
    """
    if agent != "opencode":
        return None
    totals = {
        "input_tokens": 0,
        "output_tokens": 0,
        "reasoning_tokens": 0,
        "cache_read_tokens": 0,
        "cache_write_tokens": 0,
        "cost_usd": 0.0,
        "steps": 0,
    }
    found = False
    for line in stdout.decode("utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except ValueError:
            continue
        if not isinstance(obj, dict) or obj.get("type") != "step_finish":
            continue
        part = obj.get("part")
        tokens = part.get("tokens") if isinstance(part, dict) else None
        if not isinstance(tokens, dict):
            continue
        found = True
        totals["steps"] += 1
        totals["input_tokens"] += int(tokens.get("input") or 0)
        totals["output_tokens"] += int(tokens.get("output") or 0)
        totals["reasoning_tokens"] += int(tokens.get("reasoning") or 0)
        cache = tokens.get("cache") or {}
        if isinstance(cache, dict):
            totals["cache_read_tokens"] += int(cache.get("read") or 0)
            totals["cache_write_tokens"] += int(cache.get("write") or 0)
        totals["cost_usd"] += float(part.get("cost") or 0)
    return totals if found else None


def _classify(result: dict, run: dict, verifier_timed_out: bool) -> None:
    if verifier_timed_out:
        result["failure_kind"] = "verifier_timeout"
        result["reward"] = 0.0
    elif run["timed_out"]:
        result["failure_kind"] = "agent_timeout"
    elif run["exit_code"] not in (0, None):
        result["failure_kind"] = "agent_exit_nonzero"
    elif result["reward"] == 0:
        result["failure_kind"] = "reward_zero"
    else:
        result["failure_kind"] = ""


def run_trial(task: Task, target: Target, trial_dir: Path, attempt: int) -> dict:
    # Absolute paths everywhere below: env vars like WORKSPACE are consumed
    # by subprocesses whose cwd is already the workspace, so relative
    # paths would be resolved twice and silently break verification.
    trial_dir = trial_dir.resolve()
    trial_dir.mkdir(parents=True, exist_ok=True)
    workspace = trial_dir / "workspace"
    shutil.copytree(task.environment_dir, workspace,
                    ignore=shutil.ignore_patterns("Dockerfile"))

    result: dict = {
        "schema": "assay-result/0.1",
        "task_id": task.task_id,
        "category": task.category,
        "agent": target.agent,
        "target": target.name,
        "model": target.model,
        "sandbox": target.sandbox,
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
        "usage": None,
    }
    try:
        before = _snapshot(workspace)
        timeout = target.timeout_sec if target.timeout_sec is not None else task.agent_timeout_sec
        if target.sandbox == "docker":
            _run_docker(task, target, trial_dir, workspace, timeout, result)
        else:
            _run_local(task, target, trial_dir, workspace, timeout, result)
        patch, delta = _diff_patch(before, workspace, task.environment_dir)
        (trial_dir / "diff.patch").write_text(patch, encoding="utf-8")
        result["changed_files"] = delta["changed"]
        result["added_files"] = delta["added"]
        result["removed_files"] = delta["removed"]
    except Exception as exc:  # keep the matrix alive; label, don't hide
        result["error"] = f"{type(exc).__name__}: {exc}"

    stdout_text = (trial_dir / "stdout.txt").read_text(encoding="utf-8", errors="replace") \
        if (trial_dir / "stdout.txt").is_file() else ""
    trajectory = {
        "schema_version": "assay-trajectory/0.1",
        "task_id": task.task_id,
        "agent": target.agent,
        "model": target.model,
        "sandbox": target.sandbox,
        "steps": [
            {"source": "user", "message": task.instruction},
            {"source": "agent", "message": stdout_text[-OUTPUT_CAP:] if stdout_text else ""},
        ],
        "final_metrics": {
            "duration_sec": result["agent_duration_sec"],
            "agent_exit_code": result["agent_exit_code"],
            "reward": result["reward"],
            "usage": result.get("usage"),
        },
    }
    (trial_dir / "trajectory.json").write_text(
        json.dumps(trajectory, ensure_ascii=False, indent=2), encoding="utf-8")
    (trial_dir / "result.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def _agent_argv(task: Task, target: Target, workspace: Path, in_container: bool) -> list:
    if in_container:
        argv = agents_mod.command_for(
            target, prompt=task.instruction, workspace=Path("/app"), task_dir=Path("/task"))
        if argv is None:  # oracle / nop inside the image
            if target.agent == "oracle":
                return ["/bin/sh", "/tmp/solve.sh"]
            return ["python3", "-c", "pass"]
        return argv
    argv = agents_mod.command_for(target, prompt=task.instruction,
                                  workspace=workspace, task_dir=task.root)
    if argv is None:
        argv = agents_mod.builtin_argv(target, task.solve_script)
    return argv


def _run_local(task, target, trial_dir, workspace, timeout, result) -> None:
    env = dict(os.environ)
    env.update({k: str(v) for k, v in target.env.items()})
    env["WORKSPACE"] = str(workspace)
    argv = _agent_argv(task, target, workspace, in_container=False)
    run = _spawn(argv, cwd=workspace, env=env, timeout_sec=timeout)
    (trial_dir / "stdout.txt").write_bytes(_truncate(run["stdout"]))
    (trial_dir / "stderr.txt").write_bytes(_truncate(run["stderr"]))
    result.update({"agent_exit_code": run["exit_code"], "agent_timed_out": run["timed_out"],
                   "agent_duration_sec": run["duration_sec"], "command": argv,
                   "usage": parse_agent_usage(target.agent, run["stdout"])})
    if run["missing"]:
        result["failure_kind"] = "agent_missing"
        result["error"] = f"executable not found: {argv[0]}"
        return
    reward_file = trial_dir / "reward.txt"
    v_env = dict(env)
    v_env.update({"TASK_DIR": str(task.root), "TASK_TESTS": str(task.tests_dir),
                  "REWARD_FILE": str(reward_file)})
    v_run = _spawn(["/bin/sh", str(task.tests_dir / "test.sh")], cwd=workspace,
                   env=v_env, timeout_sec=task.verifier_timeout_sec)
    _finish_verify(task, trial_dir, result, run, v_run, reward_file)


def _run_docker(task, target, trial_dir, workspace, timeout, result) -> None:
    image = ensure_docker_image(task)
    name = _container_name(trial_dir)
    mounts = [f"{workspace}:/app"]
    if target.agent == "opencode":
        mounts += _opencode_auth_mounts()
    created = _host_run(docker_run_args(name, image, mounts), timeout_sec=120)
    if created["missing"]:
        raise RuntimeError("docker CLI not found on PATH (use --sandbox local or install Docker)")
    if created["exit_code"] != 0:
        err = (created["stdout"] + created["stderr"]).decode("utf-8", errors="replace")[-1000:]
        raise RuntimeError(f"docker run failed: {err.strip()}")
    try:
        agent_env = {"WORKSPACE": "/app", **{k: str(v) for k, v in target.env.items()}}
        if target.agent == "oracle":
            _host_run(["docker", "cp", str(task.solve_script), f"{name}:/tmp/solve.sh"], 60)
        argv = _agent_argv(task, target, workspace, in_container=True)
        run = _spawn_docker_exec(name, argv, env=agent_env, timeout_sec=timeout)
        (trial_dir / "stdout.txt").write_bytes(_truncate(run["stdout"]))
        (trial_dir / "stderr.txt").write_bytes(_truncate(run["stderr"]))
        result.update({"agent_exit_code": run["exit_code"], "agent_timed_out": run["timed_out"],
                       "agent_duration_sec": run["duration_sec"], "command": argv,
                       "usage": parse_agent_usage(target.agent, run["stdout"]),
                       "docker_image": image, "docker_container": name})

        # Verify phase: only now do tests enter the container.
        _host_run(["docker", "exec", name, "mkdir", "-p", "/tests"], 60)
        _host_run(["docker", "cp", f"{task.tests_dir}/.", f"{name}:/tests"], 60)
        v_env = {"WORKSPACE": "/app", "TASK_TESTS": "/tests", "TASK_DIR": "/tests",
                 "REWARD_FILE": "/tmp/reward.txt"}
        v_run = _spawn_docker_exec(name, ["/bin/sh", "/tests/test.sh"], env=v_env,
                                   timeout_sec=task.verifier_timeout_sec)
        (trial_dir / "verifier-stdout.txt").write_bytes(_truncate(v_run["stdout"]))
        (trial_dir / "verifier-stderr.txt").write_bytes(_truncate(v_run["stderr"]))
        result["verifier_duration_sec"] = v_run["duration_sec"]
        copied = _host_run(["docker", "cp", f"{name}:/tmp/reward.txt",
                            str(trial_dir / "reward.txt")], 60)
        reward_file = trial_dir / "reward.txt" if copied["exit_code"] == 0 else trial_dir / "reward.missing"
        if v_run["missing"] or v_run["timed_out"]:
            result["failure_kind"] = "verifier_timeout" if v_run["timed_out"] else "infra_error"
            result["reward"] = 0.0
            result["status"] = "completed"
            return
        result["reward"] = _parse_reward(reward_file, v_run["exit_code"])
        _classify(result, run, verifier_timed_out=False)
        result["status"] = "completed"
    finally:
        _host_run(["docker", "rm", "-f", name], 60)


def _finish_verify(task, trial_dir, result, run, v_run, reward_file) -> None:
    (trial_dir / "verifier-stdout.txt").write_bytes(_truncate(v_run["stdout"]))
    (trial_dir / "verifier-stderr.txt").write_bytes(_truncate(v_run["stderr"]))
    result["verifier_duration_sec"] = v_run["duration_sec"]
    if v_run["missing"] or v_run["timed_out"]:
        result["failure_kind"] = "verifier_timeout" if v_run["timed_out"] else "infra_error"
        result["reward"] = 0.0
    else:
        result["reward"] = _parse_reward(reward_file, v_run["exit_code"])
        _classify(result, run, verifier_timed_out=False)
    result["status"] = "completed"


def _emit_progress(on_progress, payload: dict) -> None:
    if on_progress is None:
        return
    try:
        on_progress(payload)
    except Exception:
        pass  # progress reporting must never break a trial


def run_matrix(tasks: list, targets: list, *, suite_name: str, runs_root: Path,
               n_attempts: int = 1, jobs: int = 1, group_name: str | None = None,
               on_progress=None) -> Path:
    group_dir = runs_root.resolve() / (group_name or _now_group(suite_name))
    group_dir.mkdir(parents=True, exist_ok=True)
    jobs_list = [
        (task, target, attempt)
        for task in tasks for target in targets for attempt in range(1, n_attempts + 1)
    ]
    total = len(jobs_list)
    lock = threading.Lock()
    counter = {"started": 0, "done": 0}

    def _one(job):
        task, target, attempt = job
        label = f"{task.task_id}__{target.name}".replace("/", "-")
        suffix = f"#{attempt}" if n_attempts > 1 else ""
        with lock:
            counter["started"] += 1
            started_no = counter["started"]
            done_no = counter["done"]
        _emit_progress(on_progress, {
            "event": "started", "started": started_no, "done": done_no,
            "total": total, "task_id": task.task_id, "target": target.name,
            "attempt": attempt,
        })
        result = run_trial(task, target, group_dir / f"{label}{suffix}", attempt)
        with lock:
            counter["done"] += 1
            done_no = counter["done"]
            started_no = counter["started"]
        _emit_progress(on_progress, {
            "event": "completed", "started": started_no, "done": done_no,
            "total": total, "task_id": task.task_id, "target": target.name,
            "attempt": attempt, "status": result.get("status"),
            "reward": result.get("reward"), "failure_kind": result.get("failure_kind"),
            "duration_sec": result.get("agent_duration_sec"),
        })
        return result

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
        "targets": [{"name": t.name, "agent": t.agent, "model": t.model,
                     "sandbox": t.sandbox} for t in targets],
        "n_attempts": n_attempts,
        "jobs": jobs,
        "trials": len(results),
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    return group_dir
