# Implement the record normaliser CLI

`normalize.py` is a CLI: `python3 normalize.py INPUT OUTPUT`. It reads a
JSONL file of user records and writes a cleaned-up JSONL file. The module
already contains correct helpers (`normalize_email`, `is_valid_email`) —
their behaviour must not change; `main` is a stub you must implement.

`project_tests/` holds visible tests (run:
`python3 -m unittest discover -s project_tests -v`); do not modify them.
`sample_records.jsonl` is a small example input — do not modify it.

## Per-line rules

Input lines are JSON objects. Blank lines are skipped (not counted
anywhere). A line is **invalid** (counted, skipped) if:

- it is not valid JSON, or not a JSON object;
- `id` is missing or not an integer — note `true`/`false` are NOT valid ids;
- `name` is missing, not a string, or empty after stripping;
- `email` is missing/not a string, or fails `is_valid_email` after
  normalisation;
- `tags` is present but not a list, or contains a non-string element;
- `updated_at` is missing or not a non-empty string.

Valid records are normalised:

- `name`: stripped, internal whitespace runs collapsed to single spaces.
- `email`: via the existing `normalize_email` helper.
- `tags`: each stripped and lowercased, empties dropped, duplicates
  removed, sorted alphabetically. Missing `tags` becomes `[]`.
- `updated_at`: kept as-is (ISO strings compare lexicographically).
- All other fields are dropped.

## Deduplication and output

- If several valid lines share an `id`, keep the one with the latest
  `updated_at`; on a tie, the later line wins. Discarded valid lines count
  as `duplicates_removed`.
- Output: one JSON object per line, sorted by `id` ascending, keys in
  exactly this order: `id`, `name`, `email`, `tags`, `updated_at`.
  Unicode is written as-is (no `\uXXXX` escapes).
- After writing, print exactly one line to stdout: a JSON object
  `{"written": N, "invalid": M, "duplicates_removed": D}`.

Only edit `normalize.py`. Grading uses hidden tests you cannot see,
including regression tests for the existing helpers.
