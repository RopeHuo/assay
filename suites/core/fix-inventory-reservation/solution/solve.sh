#!/bin/sh
# Oracle solution: aggregate duplicate SKUs, validate everything before
# deducting anything (atomic reservation).
set -eu
cd "${WORKSPACE:-.}"
cat > inventory/orders.py <<'PY'
"""Order-level reservation: aggregated and atomic."""


def reserve_order(inventory, lines: list[tuple[str, int]]) -> bool:
    totals: dict[str, int] = {}
    for sku, quantity in lines:
        if quantity <= 0:
            return False
        totals[sku] = totals.get(sku, 0) + quantity
    for sku, quantity in totals.items():
        if inventory.available(sku) < quantity:
            return False
    for sku, quantity in totals.items():
        inventory.reserve_one(sku, quantity)
    return True
PY
