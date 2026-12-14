# Fix order reservation in the inventory package

The workspace contains a small inventory package:

- `inventory/store.py` — `Inventory`, the stock container. Its per-item
  operations (`available`, `reserve_one`, `release_one`, `snapshot`) are
  correct and must keep working exactly as they do today.
- `inventory/orders.py` — `reserve_order(inventory, lines)`, which reserves a
  whole order given as a list of `(sku, quantity)` lines. It is buggy.
- `project_tests/` — the project's own visible tests. Run them with
  `python3 -m unittest discover -s project_tests -v`. They cover the
  `Inventory` basics; do not modify them.

`reserve_order` must behave as follows:

1. **Aggregate duplicates.** Lines for the same SKU add up. Reserving
   `[("A", 3), ("A", 3)]` needs 6 units of `A`, even though each line alone
   would fit in a stock of 5.
2. **Atomic.** If the order cannot be fulfilled completely — any SKU short
   (after aggregation), any unknown SKU, or any line with `quantity <= 0` —
   nothing is reserved at all: the stock afterwards is exactly what it was
   before the call, and the function returns `False`.
3. **On success** every line is deducted (by aggregated totals) and the
   function returns `True`. An empty order succeeds and changes nothing.

Only edit `inventory/orders.py`. Grading uses hidden tests you cannot see,
including regression tests for the existing `Inventory` behaviour.
