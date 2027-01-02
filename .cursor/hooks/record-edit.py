#!/usr/bin/env python3
"""Record agent file edits for the stop-hook coverage nudge. Silent; no agent spam."""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import add_file  # noqa: E402


def main() -> None:
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        print("{}")
        return
    path = data.get("file_path") or data.get("path") or ""
    add_file(path)
    print("{}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("{}")
