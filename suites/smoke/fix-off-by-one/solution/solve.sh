#!/bin/sh
# Oracle solution: proves the task is solvable and the verifier accepts it.
set -eu
cd "${WORKSPACE:-.}"
cat > src/calc.py <<'PY'
"""Page counting helpers."""


def page_count(total_items: int, per_page: int) -> int:
    if total_items <= 0:
        return 0
    return (total_items + per_page - 1) // per_page
PY
