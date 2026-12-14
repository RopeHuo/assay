"""Configuration merging: defaults < file < env, with env type coercion.

Buggy starter:
  * file values are applied AFTER env vars, so the file wins over env
  * env values are never coerced (everything stays a string)
  * nested dicts are replaced wholesale instead of merged
  * the caller's `defaults` dict can be mutated through the result
"""

from __future__ import annotations

from typing import Mapping


def load_config(
    defaults: dict,
    file_values: dict | None = None,
    env: Mapping[str, str] | None = None,
    prefix: str = "APP_",
) -> dict:
    result = dict(defaults)
    if env:
        for key, value in env.items():
            if key.startswith(prefix):
                result[key[len(prefix):].lower()] = value
    if file_values:
        result.update(file_values)
    return result
