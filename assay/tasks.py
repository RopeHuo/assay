"""Task discovery: a task is a directory in Harbor's format subset.

    my-task/
      instruction.md     the prompt given to the agent
      task.toml          metadata + [agent]/[verifier] timeouts
      environment/       starter files copied into the trial workspace
      tests/test.sh      verifier; writes reward to $REWARD_FILE
      solution/solve.sh  oracle solution

Tests live OUTSIDE environment/ on purpose: the agent never sees them, so
it cannot tamper with its own grading (a lesson from SWE-bench).
"""

from __future__ import annotations

from pathlib import Path

from assay import tomlmini
from assay.models import Task


def load_task(root: Path) -> Task:
    instruction_path = root / "instruction.md"
    if not instruction_path.is_file():
        raise ValueError(f"{root}: missing instruction.md")
    meta = tomlmini.parse((root / "task.toml").read_text(encoding="utf-8")) \
        if (root / "task.toml").is_file() else {}
    md = meta.get("metadata", {})
    agent = meta.get("agent", {})
    verifier = meta.get("verifier", {})
    return Task(
        task_id=str(md.get("id") or root.name),
        root=root,
        instruction=instruction_path.read_text(encoding="utf-8").strip(),
        category=str(md.get("category", "")),
        difficulty=str(md.get("difficulty", "")),
        tags=list(md.get("tags", [])),
        agent_timeout_sec=float(agent.get("timeout_sec", 300)),
        verifier_timeout_sec=float(verifier.get("timeout_sec", 120)),
    )


def discover_suite(suite_dir: Path) -> list:
    suite_dir = suite_dir.resolve()
    if not suite_dir.is_dir():
        raise ValueError(f"suite not found: {suite_dir}")
    tasks = []
    for child in sorted(p for p in suite_dir.iterdir() if p.is_dir()):
        if (child / "instruction.md").is_file():
            tasks.append(load_task(child))
    return tasks
