"""Agent adapters: turn a Target into an argv, or a built-in behaviour.

Built-ins:
  oracle  run the task's solution/solve.sh (proves the task is solvable)
  nop     do nothing, exit 0 (proves the task is not trivially passing)

CLI presets are headless one-shot invocations. Placeholders {prompt},
{model}, {workspace}, {task_dir} are substituted in argv elements. When
{model} is empty, the element and a preceding --flag element are dropped,
so the same preset works with the harness's configured default model.

Verified locally: opencode 2.4.6 (`opencode run --help`), both on the host
and inside task docker images (suites pin it via the v2 installer:
`curl https://opencode.ai/v2/install | bash -s -- --version 2.4.6`;
the v1 installer line cannot install OpenCode 2).
Presets claude-code / codex follow their documented headless modes but are
NOT yet verified on this machine (neither CLI is installed); check
`--help` output before first real runs — see docs/design.md.
"""

from __future__ import annotations

import sys
from pathlib import Path

from assay.models import Target

PRESETS = {
    "opencode": [
        "opencode", "run", "--format", "json", "--auto", "--archived",
        "--model", "{model}", "{prompt}",
    ],
    "claude-code": [
        "claude", "-p", "{prompt}", "--output-format", "json",
        "--model", "{model}",
    ],
    "codex": [
        "codex", "exec", "--model", "{model}", "{prompt}",
    ],
}

PLACEHOLDERS = ("{prompt}", "{model}", "{workspace}", "{task_dir}")


def render_command(template: list, *, model: str, prompt: str,
                   workspace: Path, task_dir: Path) -> list:
    values = {
        "{model}": model,
        "{prompt}": prompt,
        "{workspace}": str(workspace),
        "{task_dir}": str(task_dir),
    }
    out: list = []
    for element in template:
        if element == "{model}" and not model:
            # Drop a preceding flag like "--model" together with the value.
            if out and out[-1].startswith("-"):
                out.pop()
            continue
        rendered = element
        for key, value in values.items():
            rendered = rendered.replace(key, value)
        out.append(rendered)
    return out


def command_for(target: Target, *, prompt: str, workspace: Path,
                task_dir: Path) -> list | None:
    """Return argv to spawn, or None for built-in behaviours (oracle/nop)."""
    if target.agent in ("oracle", "nop"):
        return None
    if target.agent == "cli":
        if not target.command:
            raise ValueError(f"target {target.name!r}: agent 'cli' requires a command template")
        template = target.command
    elif target.agent in PRESETS:
        template = PRESETS[target.agent]
    else:
        known = ", ".join(sorted([*PRESETS, "cli", "oracle", "nop"]))
        raise ValueError(f"target {target.name!r}: unknown agent {target.agent!r} (known: {known})")
    return render_command(template, model=target.model, prompt=prompt,
                          workspace=workspace, task_dir=task_dir)


def builtin_argv(target: Target, solve_script: Path) -> list:
    if target.agent == "oracle":
        return ["/bin/sh", str(solve_script)]
    return [sys.executable, "-c", "pass"]  # nop
