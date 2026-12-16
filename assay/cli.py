"""assay CLI.

  assay list         --suite suites/smoke
  assay oracle-check --suite suites/smoke      (task self-validation)
  assay run          --suite suites/smoke --agent opencode --model provider/model
                     --suite suites/smoke --targets targets.example.json [--target NAME ...]
  assay report       --group runs/<group-dir>
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

from assay import __version__
from assay.agents import PRESETS
from assay.models import Target
from assay.report import write_report
from assay.runner import run_matrix
from assay.tasks import discover_suite


def _load_targets(path: Path) -> list:
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw["targets"] if isinstance(raw, dict) else raw
    targets = []
    for item in items:
        targets.append(Target(
            name=item["name"],
            agent=item["agent"],
            model=item.get("model", ""),
            command=list(item.get("command", [])),
            env=dict(item.get("env", {})),
            timeout_sec=item.get("timeout_sec"),
            sandbox=item.get("sandbox", "local"),
        ))
    return targets


def _select_tasks(suite: Path, wanted: list) -> list:
    tasks = discover_suite(suite)
    if wanted:
        known = {t.task_id for t in tasks}
        missing = [w for w in wanted if w not in known]
        if missing:
            raise SystemExit(f"unknown task(s): {', '.join(missing)} (suite has: {', '.join(sorted(known))})")
        tasks = [t for t in tasks if t.task_id in wanted]
    return tasks


def _probe_agent(agent: str) -> str:
    binary = {"opencode": "opencode", "claude-code": "claude", "codex": "codex"}.get(agent)
    if binary is None:
        return "n/a (built-in or generic cli)"
    path = shutil.which(binary)
    return f"{binary}: {path}" if path else f"{binary}: NOT FOUND on PATH"


def _print_progress(payload: dict) -> None:
    """Emit structured progress for GUI consumers plus a human line."""
    print("ASSAY_PROGRESS " + json.dumps(payload, ensure_ascii=False), flush=True)
    if payload.get("event") != "completed":
        return
    reward = payload.get("reward")
    mark = "OK" if isinstance(reward, (int, float)) and reward >= 1 else "FAIL"
    duration = payload.get("duration_sec")
    suffix = f" · {duration:.1f}s" if isinstance(duration, (int, float)) else ""
    failure = payload.get("failure_kind")
    if failure:
        suffix += f" · {failure}"
    print(f"[{payload.get('done')}/{payload.get('total')}] {mark} "
          f"{payload.get('task_id')} · {payload.get('target')}{suffix}", flush=True)


def cmd_list(args) -> int:
    tasks = _select_tasks(Path(args.suite), [])
    print(f"suite {args.suite}")
    for t in tasks:
        print(f"  {t.task_id:<18} [{t.category}/{t.difficulty}] agent≤{t.agent_timeout_sec:.0f}s "
              f"verifier≤{t.verifier_timeout_sec:.0f}s tags={','.join(t.tags)}")
    print("agents:")
    for name in sorted(PRESETS):
        print(f"  {name:<14} {_probe_agent(name)}")
    print("  oracle/nop       built-in")
    docker = shutil.which("docker")
    print(f"docker:            {docker if docker else 'NOT FOUND on PATH (local sandbox only)'}")
    return 0


def cmd_oracle_check(args) -> int:
    print("oracle must score 1, nop must score 0 — otherwise the task is broken, not the agent.")
    tasks = _select_tasks(Path(args.suite), args.task or [])
    targets = [Target(name="oracle", agent="oracle", sandbox=args.sandbox),
               Target(name="nop", agent="nop", sandbox=args.sandbox)]
    group = run_matrix(tasks, targets, suite_name=Path(args.suite).name,
                       runs_root=Path(args.runs), jobs=1, group_name=None)
    summary = write_report(group)
    sanity = summary["task_sanity"]
    ok = True
    for tid in sorted(sanity):
        s = sanity[tid]
        valid = s.get("oracle") == 1.0 and s.get("nop") == 0.0
        ok = ok and valid
        print(f"  {tid:<18} oracle={s.get('oracle')} nop={s.get('nop')} -> {'OK' if valid else 'INVALID TASK'}")
    print(f"evidence: {group}")
    return 0 if ok else 1


def cmd_run(args) -> int:
    tasks = _select_tasks(Path(args.suite), args.task or [])
    if args.targets:
        targets = _load_targets(Path(args.targets))
        if args.target:
            wanted = set(args.target)
            targets = [t for t in targets if t.name in wanted]
            if not targets:
                raise SystemExit("no target matched --target filter")
    else:
        name = args.agent + (f"-{args.model.replace('/', '-')}" if args.model else "")
        targets = [Target(name=name, agent=args.agent, model=args.model or "")]
    if args.sandbox:
        for t in targets:
            t.sandbox = args.sandbox
    group = run_matrix(tasks, targets, suite_name=Path(args.suite).name,
                       runs_root=Path(args.runs), n_attempts=args.n_attempts,
                       jobs=args.jobs, on_progress=_print_progress)
    summary = write_report(group)
    for cell in summary["cells"]:
        print(f"{cell['target']:<28} pass {cell['pass_rate']:.0%}  "
              f"mean-reward {cell['mean_reward']:.2f}  trials {cell['trials']}  errors {cell['errors']}")
    if summary["failures"]:
        print(f"failures: {summary['failures']}")
    print(f"group: {group}")
    print(f"report: {group / 'summary.md'}")
    return 0


def cmd_report(args) -> int:
    group = Path(args.group)
    summary = write_report(group)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"wrote {group / 'summary.md'} and {group / 'summary.html'}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="assay", description="Evaluate any model under any agent harness.")
    parser.add_argument("--version", action="version", version=f"assay {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("list", help="list tasks in a suite and probe agent binaries")
    p.add_argument("--suite", required=True)
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("oracle-check", help="validate tasks with oracle/nop built-ins")
    p.add_argument("--suite", required=True)
    p.add_argument("--task", action="append", help="limit to one task id (repeatable)")
    p.add_argument("--sandbox", choices=["local", "docker"], default="local")
    p.add_argument("--runs", default="runs")
    p.set_defaults(func=cmd_oracle_check)

    p = sub.add_parser("run", help="run the task × target matrix")
    p.add_argument("--suite", required=True)
    p.add_argument("--task", action="append", help="limit to one task id (repeatable)")
    p.add_argument("--targets", help="JSON file with named targets")
    p.add_argument("--target", action="append", help="only this target name (repeatable)")
    p.add_argument("--agent", choices=["opencode", "claude-code", "codex", "cli", "oracle", "nop"],
                   help="single ad-hoc target (instead of --targets)")
    p.add_argument("--model", default="", help="model passed to the harness, e.g. provider/model")
    p.add_argument("--sandbox", choices=["local", "docker"], default=None,
                   help="override per-target sandbox (default: from targets file, else local)")
    p.add_argument("--n-attempts", type=int, default=1)
    p.add_argument("--jobs", type=int, default=1)
    p.add_argument("--runs", default="runs")
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("report", help="regenerate summary for an existing group dir")
    p.add_argument("--group", required=True)
    p.set_defaults(func=cmd_report)
    return parser


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "run" and not args.targets and not args.agent:
        print("assay run: pass --targets FILE or --agent NAME", file=sys.stderr)
        return 2
    return args.func(args)
