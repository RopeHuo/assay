#!/usr/bin/env python3
"""Prepare a Terminal-Bench 2.1 subset for Harbor + opencode-v2 runs.

Why: Harbor's opencode-v2 agent_to_install path (`npm install @opencode/cli@2`
inside the task container) timed out on this machine even with a 4x setup
timeout multiplier (360s -> 1440s). The workaround that works: bake OpenCode
into the task image at build time and run Harbor with `--ak skip_install=true`.

Per selected task this script:
  1. copies the task tree from a downloaded TB dataset dir,
  2. removes `docker_image = ...` from task.toml (Harbor prefers the prebuilt
     image over the local Dockerfile when present),
  3. appends an OpenCode install layer (v2 installer, pinned) to the task's
     environment/Dockerfile (Debian/apt bases only; aborts otherwise).

Excluded from the subset (documented in
docs/results-terminal-bench-free-2026-12-15.md):
  - fix-git: its Dockerfile build clones a now-inaccessible GitHub repo
  - build-cython-ext: its own oracle solution fails an upstream repo test
    in this environment, so the task fails the oracle gate itself

Usage:
    harbor download terminal-bench/terminal-bench-2-1 -o ./tb21
    uv run python scripts/prepare_tb_subset.py --source ./tb21/terminal-bench-2-1 --out ./tb-subset
    harbor run -p ./tb-subset -a opencode-v2 -m opencode/deepseek-v4.1-flash-free \\
        --ak skip_install=true -y --environment-build-timeout-multiplier 2
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

SUBSET = [
    "log-summary-date-ranges",
    "kv-store-grpc",
    "regex-log",
    "sanitize-git-repo",
]

INSTALL_BLOCK = """
# Added by assay scripts/prepare_tb_subset.py: bake OpenCode into the image
# so Harbor can run with skip_install=true (its npm-based agent setup times
# out in this environment).
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates git && rm -rf /var/lib/apt/lists/*
ARG OPENCODE_VERSION={version}
RUN curl -fsSL https://opencode.ai/v2/install | bash -s -- --version ${{OPENCODE_VERSION}}
ENV PATH="/root/.opencode/bin:${{PATH}}"
"""


def prepare_task(src: Path, dst: Path, opencode_version: str) -> None:
    dockerfile = src / "environment" / "Dockerfile"
    text = dockerfile.read_text(encoding="utf-8")
    from_lines = [l.strip() for l in text.splitlines() if l.strip().startswith("FROM ")]
    debian_family = ("debian", "ubuntu", "python:", "slim")
    if not any(any(marker in line.lower() for marker in debian_family)
               for line in from_lines):
        raise SystemExit(
            f"{src.name}: Dockerfile base ({from_lines}) is not Debian-family; "
            "the install block uses apt-get, adapt manually"
        )
    shutil.copytree(src, dst)
    toml_path = dst / "task.toml"
    lines = [l for l in toml_path.read_text(encoding="utf-8").splitlines()
             if not l.startswith("docker_image")]
    toml_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    with (dst / "environment" / "Dockerfile").open("a", encoding="utf-8") as fh:
        fh.write(INSTALL_BLOCK.format(version=opencode_version))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True,
                        help="downloaded TB dataset dir (contains task dirs)")
    parser.add_argument("--out", default="tb-subset",
                        help="output dir for prepared tasks (default: tb-subset)")
    parser.add_argument("--opencode-version", default="2.5.1")
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args(argv)

    source, out = Path(args.source), Path(args.out)
    if not source.is_dir():
        print(f"source dir not found: {source}", file=sys.stderr)
        return 2
    if out.exists() and any(out.iterdir()) and not args.overwrite:
        print(f"{out} exists and is non-empty; pass --overwrite", file=sys.stderr)
        return 2
    out.mkdir(parents=True, exist_ok=True)
    for name in SUBSET:
        src = source / name
        if not src.is_dir():
            print(f"missing task in source: {src}", file=sys.stderr)
            return 2
        dst = out / name
        if dst.exists():
            shutil.rmtree(dst)
        prepare_task(src, dst, args.opencode_version)
        print(f"prepared {name}")
    print(f"subset ready at {out} ({len(SUBSET)} tasks)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
