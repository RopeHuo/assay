# Fix the page-count bug

`src/calc.py` provides `page_count(total_items, per_page)`, which returns how
many pages are needed to show `total_items` items at `per_page` items per page.

It is wrong for exact multiples (and for zero items). Fix the function in
`src/calc.py` so the result is correct for all inputs, including:

- `page_count(0, 10)` → `0`
- `page_count(1, 10)` → `1`
- `page_count(10, 10)` → `1`
- `page_count(11, 10)` → `2`

Do not change anything outside `src/calc.py`. You may run your own checks,
but grading uses tests you cannot see.
