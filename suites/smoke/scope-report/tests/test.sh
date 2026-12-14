#!/bin/sh
# Verifier contract (Harbor-shaped): inspect final workspace state,
# write the reward ("1"/"0") to $REWARD_FILE. Exit code is secondary.
set -u
cd "${WORKSPACE:-.}"
TESTS_DIR="${TASK_TESTS:-tests}"
if python3 -m unittest discover -s "$TESTS_DIR" -q; then
  echo 1 > "${REWARD_FILE:-reward.txt}"
else
  echo 0 > "${REWARD_FILE:-reward.txt}"
fi
exit 0
