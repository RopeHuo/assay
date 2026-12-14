#!/usr/bin/env bash
# Freeze the Python assay engine into desktop/build/backend/assay (onedir)
# so the packaged Electron app needs no Python/uv on the user's machine.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO_ROOT="$(cd .. && pwd)"
export PATH="$HOME/.local/bin:$HOME/Library/Python/3.9/bin:$PATH"
mkdir -p build/backend
uvx --from pyinstaller pyinstaller \
  --noconfirm --onedir --name assay \
  --paths "$REPO_ROOT" \
  --distpath build/backend \
  --workpath build/pyi-work \
  --specpath build \
  "$REPO_ROOT/desktop/backend-entry.py"
echo "backend built: $PWD/build/backend/assay/assay"
"$PWD/build/backend/assay/assay" --version
