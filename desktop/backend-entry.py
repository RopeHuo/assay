"""PyInstaller entrypoint for the frozen assay engine binary."""

import os
import sys

# In dev-tree builds the assay package lives one directory up; in the
# frozen bundle PyInstaller has already collected it.
_repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if os.path.isdir(os.path.join(_repo_root, "assay")) and _repo_root not in sys.path:
    sys.path.insert(0, _repo_root)

from assay.cli import main

if __name__ == "__main__":
    raise SystemExit(main())
