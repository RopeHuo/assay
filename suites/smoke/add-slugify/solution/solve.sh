#!/bin/sh
set -eu
cd "${WORKSPACE:-.}"
cat > textutils.py <<'PY'
"""Text helpers."""

import re
import unicodedata


def slugify(text: str) -> str:
    ascii_text = (
        unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    )
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower())
    return slug.strip("-")
PY
