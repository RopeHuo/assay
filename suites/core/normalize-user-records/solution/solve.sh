#!/bin/sh
# Oracle solution: implement main(), keep the helpers untouched.
set -eu
cd "${WORKSPACE:-.}"
cat > normalize.py <<'PY'
#!/usr/bin/env python3
"""Normalise a JSONL file of user records: python3 normalize.py IN OUT."""

import json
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


def _normalize_record(obj):
    if not isinstance(obj, dict):
        return None
    rid = obj.get("id")
    if isinstance(rid, bool) or not isinstance(rid, int):
        return None
    name = obj.get("name")
    if not isinstance(name, str) or not name.strip():
        return None
    name = " ".join(name.split())
    email_raw = obj.get("email")
    if not isinstance(email_raw, str):
        return None
    email = normalize_email(email_raw)
    if not is_valid_email(email):
        return None
    tags_raw = obj.get("tags", [])
    if not isinstance(tags_raw, list):
        return None
    tags = []
    for tag in tags_raw:
        if not isinstance(tag, str):
            return None
        cleaned = tag.strip().lower()
        if cleaned and cleaned not in tags:
            tags.append(cleaned)
    tags.sort()
    updated_at = obj.get("updated_at")
    if not isinstance(updated_at, str) or not updated_at:
        return None
    return {
        "id": rid,
        "name": name,
        "email": email,
        "tags": tags,
        "updated_at": updated_at,
    }


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 2:
        print("usage: normalize.py INPUT OUTPUT", file=sys.stderr)
        return 2
    best: dict[int, dict] = {}
    invalid = 0
    duplicates_removed = 0
    with open(args[0], encoding="utf-8") as fin:
        for line in fin:
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except ValueError:
                invalid += 1
                continue
            record = _normalize_record(obj)
            if record is None:
                invalid += 1
                continue
            rid = record["id"]
            if rid in best:
                duplicates_removed += 1
                if record["updated_at"] >= best[rid]["updated_at"]:
                    best[rid] = record
            else:
                best[rid] = record
    records = [best[rid] for rid in sorted(best)]
    with open(args[1], "w", encoding="utf-8") as fout:
        for record in records:
            fout.write(json.dumps(record, ensure_ascii=False) + "\n")
    print(json.dumps({
        "written": len(records),
        "invalid": invalid,
        "duplicates_removed": duplicates_removed,
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
PY
