# Implement the sales CSV summariser

`sales.py` contains:

- `format_summary(summary: dict) -> str` — already implemented and correct.
  Its behaviour must not change.
- `summarize_csv(path)` — a stub raising `NotImplementedError`. Implement it.

`project_tests/` holds the project's visible tests (run:
`python3 -m unittest discover -s project_tests -v`); do not modify them.

## Input format

A CSV file whose header includes the columns `product`, `quantity` and
`unit_price` (in any order; quoted fields may contain commas). If any of
the three columns is missing from the header, raise `ValueError`.

## `summarize_csv(path)` returns

```python
{
  "total_revenue": float,   # rounded to 2 decimals
  "row_count": int,         # valid rows
  "invalid_rows": int,
  "by_product": {
      product: {"revenue": float, "count": int},  # revenue rounded to 2dp
      ...
  },
}
```

Row rules:

- Blank lines are skipped silently — they are neither valid nor invalid.
- A row is **invalid** (counted in `invalid_rows`, excluded from totals) if:
  `product` is empty after stripping whitespace; `quantity` is not a
  positive integer (`2.0`, `0`, `-1`, `abc` are all invalid); or
  `unit_price` is not a number or is negative.
- A valid row contributes `quantity * unit_price` to its (stripped)
  product's revenue, and `count` for a product is its number of valid
  rows. Product names keep their original case.
- Rounding is Python's built-in `round(x, 2)` applied to the final totals.

Only edit `sales.py` (only `summarize_csv` needs implementing). Grading
uses hidden tests you cannot see, including regression tests for
`format_summary`.
