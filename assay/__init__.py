"""assay — evaluate any model under any agent harness, on the same tasks.

The engine here is intentionally small. Task format, reward contract and
trajectory shape follow Harbor / ATIF (see docs/design.md); the second
phase runs the same tasks through real Harbor for parity checks.
"""

__version__ = "0.1.0"
