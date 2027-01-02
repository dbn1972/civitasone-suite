"""Shared hook state in TMPDIR (not the repo)."""
from __future__ import annotations

import json
import os
import tempfile

STATE_PATH = os.path.join(tempfile.gettempdir(), "civitasone-kiro-hook-state.json")


def load() -> dict:
    try:
        with open(STATE_PATH, encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            data.setdefault("files", [])
            data.setdefault("nudged", [])
            return data
    except (OSError, json.JSONDecodeError, TypeError):
        pass
    return {"files": [], "nudged": []}


def save(state: dict) -> None:
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh)
    os.replace(tmp, STATE_PATH)


def add_file(path: str) -> None:
    if not path:
        return
    state = load()
    files = state.setdefault("files", [])
    if path not in files:
        files.append(path)
        save(state)
