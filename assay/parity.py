"""Harbor parity: run the same tasks under real Harbor and assay, compare.

Parity here means: for oracle and nop (the two agents both engines share),
every task must receive the same reward from both engines. A mismatch is a
bug in one of the engines (or in the task's dual-engine compatibility) —
never something to explain away.

Harbor job layout parsed here:
    jobs/<job>/<trial>/result.json
      task_name: "assay/<task-id>" (org/name from task.toml [task])
      verifier_result.rewards.reward: float
      exception_info: null, or {"exception_type": ...} on infra errors
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path


def harbor_rewards(job_dir: Path) -> dict[str, float | str]:
    """Map task_id -> reward (float) or 'error:<type>' for one Harbor job."""
    rewards: dict[str, float | str] = {}
    for result_path in sorted(job_dir.glob("*/result.json")):
        data = json.loads(result_path.read_text(encoding="utf-8"))
        task_id = str(data.get("task_name", "")).rsplit("/", 1)[-1]
        if not task_id:
            continue
        exception = data.get("exception_info")
        if exception:
            exc_type = exception.get("exception_type", "unknown")
            rewards[task_id] = f"error:{exc_type}"
            continue
        rewards[task_id] = float(
            (data.get("verifier_result") or {}).get("rewards", {}).get("reward", 0.0)
        )
    return rewards


def compare_rewards(
    assay_rewards: dict[str, dict[str, float]],
    harbor_by_agent: dict[str, dict[str, float | str]],
) -> list[dict]:
    """Build per-task comparison rows; mismatches are flagged, not hidden.

    assay_rewards:   {task_id: {"oracle": 1.0, "nop": 0.0}}
    harbor_by_agent: {"oracle": {task_id: 1.0}, "nop": {task_id: 0.0}}
    """
    rows = []
    for task_id in sorted(assay_rewards):
        for agent in ("oracle", "nop"):
            assay_reward = assay_rewards[task_id].get(agent)
            harbor_reward = harbor_by_agent.get(agent, {}).get(task_id, "missing")
            rows.append({
                "task": task_id,
                "agent": agent,
                "assay": assay_reward,
                "harbor": harbor_reward,
                "match": harbor_reward == assay_reward,
            })
    return rows


def run_harbor_job(
    suite_path: Path,
    agent: str,
    jobs_dir: Path,
    *,
    harbor_bin: str | None = None,
    timeout_sec: float = 3600,
) -> Path:
    """Run one Harbor job (oracle/nop) over a suite dir; return its job dir."""
    binary = harbor_bin or shutil.which("harbor")
    if not binary:
        raise RuntimeError("harbor not found on PATH (uv tool install harbor)")
    jobs_dir.mkdir(parents=True, exist_ok=True)
    before = {p.name for p in jobs_dir.iterdir() if p.is_dir()}
    cmd = [
        binary, "run", "-p", str(suite_path.resolve()),
        "-a", agent, "-y", "-o", str(jobs_dir.resolve()),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_sec)
    new_dirs = sorted(
        p for p in jobs_dir.iterdir()
        if p.is_dir() and p.name not in before
    )
    if not new_dirs:
        tail = (proc.stdout + proc.stderr)[-2000:]
        raise RuntimeError(
            f"harbor run produced no job dir for {suite_path} ({agent}):\n{tail}"
        )
    return new_dirs[-1]
