"""Aggregation: trial result.json files -> summary.json / .md / .html.

Statistics rules (the consensus, not decoration):
  - pass rate is over ALL trials of a cell; harness errors (agent_missing,
    infra_error) are counted separately AND stay in the denominator —
    silently dropping them would flatter broken setups.
  - with n_attempts > 1 we report per-cell mean reward; for a suite
    verdict prefer several attempts over one lucky run.
  - task sanity: oracle must score 1 and nop must score 0 on every task,
    otherwise the task itself is suspect and its cells are flagged.
"""

from __future__ import annotations

import html
import json
from collections import defaultdict
from pathlib import Path


def collect(group_dir: Path) -> list:
    results = []
    for path in sorted(group_dir.glob("*/result.json")):
        results.append(json.loads(path.read_text(encoding="utf-8")))
    return results


def summarize(results: list) -> dict:
    cells: dict = {}
    failures: dict = defaultdict(int)
    sanity: dict = {}
    for r in results:
        key = (r["target"], r["agent"], r["model"])
        cell = cells.setdefault(key, {"trials": 0, "reward_sum": 0.0, "passed": 0,
                                      "errors": 0, "duration_sum": 0.0,
                                      "usage": {"input_tokens": 0, "output_tokens": 0,
                                                "reasoning_tokens": 0, "cache_read_tokens": 0,
                                                "cache_write_tokens": 0, "cost_usd": 0.0,
                                                "steps": 0, "trials": 0},
                                      "by_task": defaultdict(lambda: {"trials": 0, "passed": 0})})
        usage = r.get("usage")
        if isinstance(usage, dict):
            cell_usage = cell["usage"]
            for field in ("input_tokens", "output_tokens", "reasoning_tokens",
                          "cache_read_tokens", "cache_write_tokens", "steps"):
                cell_usage[field] += int(usage.get(field) or 0)
            cell_usage["cost_usd"] += float(usage.get("cost_usd") or 0)
            cell_usage["trials"] += 1
        cell["trials"] += 1
        cell["reward_sum"] += float(r["reward"])
        cell["duration_sum"] += float(r.get("agent_duration_sec") or 0)
        if float(r["reward"]) >= 1.0:
            cell["passed"] += 1
        if r["status"] != "completed" or r.get("failure_kind") in ("agent_missing", "infra_error"):
            cell["errors"] += 1
        task_cell = cell["by_task"][r["task_id"]]
        task_cell["trials"] += 1
        if float(r["reward"]) >= 1.0:
            task_cell["passed"] += 1
        if r.get("failure_kind"):
            failures[r["failure_kind"]] += 1
        # Task sanity from built-in targets.
        if r["agent"] == "oracle":
            sanity.setdefault(r["task_id"], {})["oracle"] = float(r["reward"])
        if r["agent"] == "nop":
            sanity.setdefault(r["task_id"], {})["nop"] = float(r["reward"])

    suspect = [tid for tid, s in sanity.items()
               if s.get("oracle", 1.0) < 1.0 or s.get("nop", 0.0) >= 1.0]
    summary_cells = []
    for (target, agent, model), cell in sorted(cells.items()):
        trials = cell["trials"]
        cell_usage = dict(cell["usage"])
        cell_usage["cost_usd"] = round(cell_usage["cost_usd"], 6)
        summary_cells.append({
            "target": target, "agent": agent, "model": model,
            "trials": trials,
            "pass_rate": round(cell["passed"] / trials, 4) if trials else 0.0,
            "mean_reward": round(cell["reward_sum"] / trials, 4) if trials else 0.0,
            "errors": cell["errors"],
            "usage": cell_usage,
            "mean_duration_sec": round(cell["duration_sum"] / trials, 2) if trials else 0.0,
            "by_task": {k: {"trials": v["trials"], "passed": v["passed"]}
                        for k, v in sorted(cell["by_task"].items())},
        })
    return {
        "trials": len(results),
        "cells": summary_cells,
        "failures": dict(sorted(failures.items())),
        "task_sanity": sanity,
        "suspect_tasks": suspect,
    }


def _matrix_rows(summary: dict, task_ids: list) -> list:
    rows = []
    header = ["target", *task_ids, "overall"]
    for cell in summary["cells"]:
        row = [f"{cell['target']}"]
        for tid in task_ids:
            t = cell["by_task"].get(tid)
            row.append(f"{t['passed']}/{t['trials']}" if t else "—")
        row.append(f"{cell['pass_rate']:.0%} (mean {cell['mean_reward']:.2f}, "
                   f"{cell['trials']} trials, {cell['errors']} errors)")
        usage = cell.get("usage") or {}
        if usage.get("trials"):
            total_tokens = (usage.get("input_tokens", 0) + usage.get("output_tokens", 0)
                            + usage.get("reasoning_tokens", 0))
            row[-1] += f" tokens {total_tokens} ({usage['trials']} priced trials)"
        rows.append(row)
    return header, rows


def render_markdown(summary: dict, group_name: str, task_ids: list) -> str:
    header, rows = _matrix_rows(summary, task_ids)
    lines = [
        f"# assay report — {group_name}",
        "",
        f"- trials: {summary['trials']}",
        f"- failure kinds: {summary['failures'] or 'none'}",
        f"- suspect tasks (oracle≠1 or nop≥1): {summary['suspect_tasks'] or 'none'}",
        "",
        "| " + " | ".join(header) + " |",
        "| " + " | ".join("---" for _ in header) + " |",
    ]
    lines += ["| " + " | ".join(row) + " |" for row in rows]
    lines += ["", "Pass = reward ≥ 1. Errors stay in the denominator. "
                  "One attempt proves little — use --n-attempts > 1 for verdicts.", ""]
    return "\n".join(lines)


def render_html(summary: dict, group_name: str, task_ids: list) -> str:
    header, rows = _matrix_rows(summary, task_ids)
    head = "".join(f"<th>{html.escape(h)}</th>" for h in header)
    body = "".join(
        "<tr>" + "".join(f"<td>{html.escape(c)}</td>" for c in row) + "</tr>" for row in rows)
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>assay report — {html.escape(group_name)}</title>
<style>
  body {{ background:#F3EFE6; color:#191713; font:15px/1.65 system-ui,sans-serif; margin:40px auto; max-width:1080px; padding:0 20px; }}
  h1 {{ font-size:24px; letter-spacing:-.03em; }}
  .meta {{ font-family:ui-monospace,Menlo,monospace; font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:#625B51; }}
  table {{ border-collapse:collapse; width:100%; margin-top:24px; }}
  th,td {{ border:1px solid #DED6C8; padding:8px 12px; text-align:left; font-size:13px; }}
  th {{ font-family:ui-monospace,Menlo,monospace; font-size:10px; letter-spacing:.14em; text-transform:uppercase; }}
  td:first-child {{ border-left:3px solid #D84A21; font-weight:600; }}
  .note {{ color:#625B51; font-size:13px; margin-top:16px; }}
</style></head><body>
<h1>assay report</h1>
<p class="meta">{html.escape(group_name)} · {summary['trials']} trials · failures: {html.escape(str(summary['failures'] or 'none'))}</p>
<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>
<p class="note">Pass = reward ≥ 1. Harness errors (agent_missing / infra_error) stay in the denominator.
Suspect tasks (oracle must pass, nop must fail): {html.escape(str(summary['suspect_tasks'] or 'none'))}.</p>
</body></html>
"""


def write_report(group_dir: Path) -> dict:
    results = collect(group_dir)
    summary = summarize(results)
    manifest = {}
    manifest_path = group_dir / "manifest.json"
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    task_ids = manifest.get("tasks") or sorted({r["task_id"] for r in results})
    (group_dir / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    (group_dir / "summary.md").write_text(
        render_markdown(summary, group_dir.name, task_ids), encoding="utf-8")
    (group_dir / "summary.html").write_text(
        render_html(summary, group_dir.name, task_ids), encoding="utf-8")
    return summary
