# Implement slugify

`textutils.py` contains a stub. Implement `slugify(text: str) -> str` so that:

- the result is lowercase ASCII,
- every run of characters that are not `a-z`/`0-9` becomes a single `-`,
- no leading or trailing `-`,
- accented letters are stripped to their base form (`café` → `cafe`),
- an empty or punctuation-only string returns `""`.

Examples: `"Hello, World!"` → `"hello-world"`, `"  A--B  "` → `"a-b"`,
`"Café Über"` → `"cafe-uber"`, `"!!!"` → `""`.

Only edit `textutils.py`. Grading uses tests you cannot see, including
edge cases beyond the examples above.
