"""Data model: Task (what to measure) and Target (who is measured).

A Target is one cell of the matrix: an agent harness (opencode, Claude
Code, Codex, a generic CLI, or the built-in oracle/nop) paired with one
model. The same Task set can be run against any combination of targets —
that matrix is the whole point of the tool.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Task:
    task_id: str
    root: Path  # directory containing instruction.md, task.toml, ...
    instruction: str
    category: str = ""
    difficulty: str = ""
    tags: list = field(default_factory=list)
    agent_timeout_sec: float = 300.0
    verifier_timeout_sec: float = 120.0

    @property
    def environment_dir(self) -> Path:
        return self.root / "environment"

    @property
    def tests_dir(self) -> Path:
        return self.root / "tests"

    @property
    def solve_script(self) -> Path:
        return self.root / "solution" / "solve.sh"


@dataclass
class Target:
    name: str  # label used in reports, e.g. "opencode-glm-5.3"
    agent: str  # preset name or "cli"
    model: str = ""
    command: list = field(default_factory=list)  # required when agent == "cli"
    env: dict = field(default_factory=dict)
    timeout_sec: float | None = None  # overrides task timeout when set
    sandbox: str = "local"  # "local" (directory copy) or "docker" (container)
