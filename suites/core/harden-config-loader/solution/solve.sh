#!/bin/sh
# Oracle solution: defaults < file < env, recursive merge, typed env coercion.
set -eu
cd "${WORKSPACE:-.}"
cat > config_loader.py <<'PY'
"""Configuration merging: defaults < file < env, with env type coercion."""

from __future__ import annotations

import copy
from typing import Mapping

_TRUE_VALUES = {"1", "true", "yes", "on"}
_FALSE_VALUES = {"0", "false", "no", "off"}


def _merge(dst: dict, src: dict) -> None:
    for key, value in src.items():
        if key in dst and isinstance(dst[key], dict) and isinstance(value, dict):
            _merge(dst[key], value)
        else:
            dst[key] = copy.deepcopy(value)


def _coerce(value: str, reference):
    text = value if isinstance(value, str) else str(value)
    if isinstance(reference, bool):
        norm = text.strip().lower()
        if norm in _TRUE_VALUES:
            return True
        if norm in _FALSE_VALUES:
            return False
        raise ValueError(f"invalid boolean value: {value!r}")
    if isinstance(reference, int):
        return int(text.strip())
    if isinstance(reference, float):
        return float(text.strip())
    return value


def load_config(
    defaults: dict,
    file_values: dict | None = None,
    env: Mapping[str, str] | None = None,
    prefix: str = "APP_",
) -> dict:
    result = copy.deepcopy(defaults)
    if file_values:
        _merge(result, file_values)
    if env:
        for key, value in env.items():
            if not key.startswith(prefix):
                continue
            config_key = key[len(prefix):].lower()
            if config_key in result:
                reference = result[config_key]
                if isinstance(reference, dict):
                    raise ValueError(
                        f"env var {key} targets dict-valued key {config_key!r}"
                    )
                result[config_key] = _coerce(value, reference)
            else:
                result[config_key] = value
    return result
PY
