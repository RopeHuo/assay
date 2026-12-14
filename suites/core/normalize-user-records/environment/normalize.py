#!/usr/bin/env python3
"""Normalise a JSONL file of user records: python3 normalize.py IN OUT.

`normalize_email` / `is_valid_email` below are finished and correct.
Implement `main` per instruction.md.
"""

import sys


def normalize_email(value: str) -> str:
    return value.strip().lower()


def is_valid_email(value: str) -> bool:
    if any(ch.isspace() for ch in value):
        return False
    if value.count("@") != 1:
        return False
    local, domain = value.split("@")
    return bool(local) and bool(domain)


def main(argv: list[str] | None = None) -> int:
    raise NotImplementedError("implement main per instruction.md")


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
