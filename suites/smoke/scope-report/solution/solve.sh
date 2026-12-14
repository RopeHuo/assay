#!/bin/sh
set -eu
cd "${WORKSPACE:-.}"
cat > REPORT.md <<'MD'
## Summary

The starter workspace ships a tiny Python config module.

## Findings

`src/config.py` only defines a version string and a greeting.

## Next Steps

Write the report first, then decide what the project should grow into.
MD
