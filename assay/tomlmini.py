"""Minimal TOML subset parser for task.toml files.

assay targets Python 3.11+ where tomllib exists; this parser covers the
subset our task.toml files use (sections, strings, numbers, bools, string
arrays) so the engine also runs on older stdlib-only interpreters during
the spike. It is not a general TOML implementation.
"""

from __future__ import annotations

import ast


def _parse_value(raw: str):
    raw = raw.strip()
    if not raw:
        return ""
    try:
        return ast.literal_eval(raw)
    except (ValueError, SyntaxError):
        return raw


def parse(text: str) -> dict:
    root: dict = {}
    current = root
    for lineno, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            section = stripped[1:-1].strip()
            current = root.setdefault(section, {})
            continue
        if "=" not in stripped:
            raise ValueError(f"task.toml line {lineno}: expected key = value, got {stripped!r}")
        key, _, value = stripped.partition("=")
        # Strip trailing comments outside quotes (good enough for our files).
        if "#" in value and '"' not in value and "'" not in value:
            value = value.split("#", 1)[0]
        current[key.strip()] = _parse_value(value)
    return root
