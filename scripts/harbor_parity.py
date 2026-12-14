#!/usr/bin/env python3
"""Harbor parity check: same tasks, both engines, compare oracle/nop rewards.

Usage (from repo root):
    uv run python scripts/harbor_parity.py [--suite suites/smoke ...]
                                           [--sandbox local|docker]
                                           [--jobs-dir DIR] [--out FILE]

Runs assay's oracle-check equivalents in temp dirs, then real Harbor jobs
(`harbor run -p <suite> -a oracle|nop`), prints a per-task match table and
exits non-zero on any mismatch. Requires: docker compose plugin for
Harbor's docker environment.
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from assay.models import Target  # noqa: E402
from assay.parity import compare_rewards, harbor_rewards, run_harbor_job  # noqa: E402
from assay.report import write_report  # noqa: E402
from assay.runner import run_matrix  # noqa: E402
from assay.tasks import discover_suite  # noqa: E402


def assay_rewards(suite: Path, sandbox: str, runs_root: Path) -> dict:
    tasks = discover_suite(suite)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    group = run_matrix(
        tasks,
        [Target(name="oracle", agent="oracle", sandbox=sandbox),
         Target(name="nop", agent="nop", sandbox=sandbox)],
        suite_name=suite.name,
        runs_root=runs_root,
        jobs=1,
        group_name=f"parity-{stamp}-{suite.name}",
    )
    return write_report(group)["task_sanity"]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", action="append", default=[],
                        help="suite dir (repeatable; default: smoke + core)")
    parser.add_argument("--sandbox", choices=["local", "docker"], default="local",
                        help="assay sandbox for the assay side of the comparison")
    parser.add_argument("--jobs-dir", default="parity-jobs",
                        help="Harbor jobs output dir (default: parity-jobs)")
    parser.add_argument("--out", default="",
                        help="write the full comparison JSON to this file")
    args = parser.parse_args(argv)

    suites = [Path(s) for s in args.suite] or [Path("suites/smoke"), Path("suites/core")]
    jobs_dir = Path(args.jobs_dir)
    all_rows = []
    Path("runs").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=Path("runs")) as tmp:
        runs_root = Path(tmp)
        for suite in suites:
            print(f"== suite {suite} (assay, sandbox={args.sandbox})")
            mine = assay_rewards(suite, args.sandbox, runs_root)
            harbor_by_agent = {}
            for agent in ("oracle", "nop"):
                print(f"== suite {suite} (harbor, agent={agent})")
                job_dir = run_harbor_job(suite, agent, jobs_dir)
                harbor_by_agent[agent] = harbor_rewards(job_dir)
                print(f"   job: {job_dir}")
            rows = compare_rewards(mine, harbor_by_agent)
            for row in rows:
                mark = "OK " if row["match"] else "MISMATCH"
                print(f"  [{mark}] {row['task']:<32} {row['agent']:<6} "
                      f"assay={row['assay']} harbor={row['harbor']}")
            all_rows.extend(rows)

    report = {
        "schema": "assay-harbor-parity/0.1",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "rows": all_rows,
        "all_match": all(r["match"] for r in all_rows),
    }
    if args.out:
        Path(args.out).write_text(
            json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"wrote {args.out}")
    print("PARITY OK" if report["all_match"] else "PARITY FAILED")
    return 0 if report["all_match"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
