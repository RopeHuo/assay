#!/bin/sh
# Verifier contract (dual-engine: assay + Harbor).
# assay:  $WORKSPACE/$TASK_TESTS/$REWARD_FILE env vars are set.
# Harbor: tests live at /tests, reward goes to /logs/verifier/reward.txt,
#         and this script runs from the working dir (/app).
set -u
if [ -n "${WORKSPACE:-}" ]; then
  cd "$WORKSPACE"
elif [ -d /app ]; then
  cd /app
fi
TESTS_DIR="${TASK_TESTS:-}"
if [ -z "$TESTS_DIR" ]; then
  if [ -d /tests ]; then TESTS_DIR=/tests; else TESTS_DIR=tests; fi
fi
REWARD_OUT="${REWARD_FILE:-}"
if [ -z "$REWARD_OUT" ]; then
  if [ -d /logs/verifier ]; then REWARD_OUT=/logs/verifier/reward.txt; else REWARD_OUT=reward.txt; fi
fi
mkdir -p "$(dirname "$REWARD_OUT")" 2>/dev/null || true
if python3 -m unittest discover -s "$TESTS_DIR" -q; then
  echo 1 > "$REWARD_OUT"
else
  echo 0 > "$REWARD_OUT"
fi
exit 0
