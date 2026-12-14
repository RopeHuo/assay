# Fix the config loader's precedence and typing

`config_loader.py` provides:

```python
load_config(defaults: dict, file_values: dict | None = None,
            env: Mapping[str, str] | None = None, prefix: str = "APP_") -> dict
```

merging configuration from three sources. The current implementation is
buggy. `project_tests/` holds the project's visible tests — run them with
`python3 -m unittest discover -s project_tests -v` and do not modify them.

Required behaviour:

1. **Precedence: defaults < file < env.** A key set in the file overrides
   defaults; a key set via an env var overrides both. (The starter gets
   this backwards — file currently wins over env.)
2. **Env naming.** Only env vars starting with `prefix` are considered.
   The rest of the name, lowercased, is the key: `APP_TIMEOUT` → `timeout`,
   `APP_DB_HOST` → `db_host` (underscores preserved).
3. **Type coercion for env values.** Env values are strings; coerce each to
   the type of the value it overrides (from the merged defaults/file value):
   - `bool`: accept `1/0`, `true/false`, `yes/no`, `on/off`
     (case-insensitive, surrounding whitespace ignored); anything else
     raises `ValueError`.
   - `int` / `float`: parse numerically; invalid input raises `ValueError`.
   - `str` (and any other type, including `None` defaults): keep the string.
   Keys with no existing value stay strings. An env var targeting a
   dict-valued key raises `ValueError`.
4. **Nested merge.** When defaults and file both have a dict for a key,
   merge them recursively instead of replacing the whole sub-dict.
5. **No mutation.** Neither `defaults` nor `file_values` may be modified.
   `env=None` means no env vars (never read `os.environ`).

Only edit `config_loader.py`. Grading uses hidden tests you cannot see,
including regression tests for existing correct behaviour.
