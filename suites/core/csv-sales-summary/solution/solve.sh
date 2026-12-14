#!/bin/sh
# Oracle solution: implement summarize_csv, leave format_summary untouched.
set -eu
cd "${WORKSPACE:-.}"
cat > sales.py <<'PY'
"""Sales CSV summarisation."""

import csv
import math


def summarize_csv(path):
    """Summarise a sales CSV. See instruction.md for the full contract."""
    total = 0.0
    by_product: dict = {}
    row_count = 0
    invalid_rows = 0
    with open(path, newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames is not None:
            reader.fieldnames = [name.strip() for name in reader.fieldnames]
        required = {"product", "quantity", "unit_price"}
        if not required.issubset(set(reader.fieldnames or [])):
            raise ValueError(
                f"CSV header must include {sorted(required)}, got {reader.fieldnames!r}"
            )
        for row in reader:
            values = [row.get(name) for name in ("product", "quantity", "unit_price")]
            if all(v is None or str(v).strip() == "" for v in values):
                continue  # blank line: neither valid nor invalid
            product = (row.get("product") or "").strip()
            try:
                quantity = int((row.get("quantity") or "").strip())
            except ValueError:
                invalid_rows += 1
                continue
            try:
                unit_price = float((row.get("unit_price") or "").strip())
            except ValueError:
                invalid_rows += 1
                continue
            if (
                not product
                or quantity <= 0
                or unit_price < 0
                or not math.isfinite(unit_price)
            ):
                invalid_rows += 1
                continue
            revenue = quantity * unit_price
            total += revenue
            row_count += 1
            entry = by_product.setdefault(product, {"revenue": 0.0, "count": 0})
            entry["revenue"] += revenue
            entry["count"] += 1
    for entry in by_product.values():
        entry["revenue"] = round(entry["revenue"], 2)
    return {
        "total_revenue": round(total, 2),
        "row_count": row_count,
        "invalid_rows": invalid_rows,
        "by_product": by_product,
    }


def format_summary(summary: dict) -> str:
    lines = [
        f"Total revenue: ${summary['total_revenue']:.2f} "
        f"({summary['row_count']} valid rows, {summary['invalid_rows']} invalid)"
    ]
    for product in sorted(summary["by_product"]):
        info = summary["by_product"][product]
        lines.append(f"{product}: ${info['revenue']:.2f} ({info['count']})")
    return "\n".join(lines) + "\n"
PY
