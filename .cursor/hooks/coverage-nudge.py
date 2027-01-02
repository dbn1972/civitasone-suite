#!/usr/bin/env python3
"""Once per task: remind ≥80% line coverage if service/app/package code was edited."""
from __future__ import annotations

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_PATH, load, save  # noqa: E402

CODE_RE = re.compile(
    r"(^|/)(services|apps|packages)/.+\.(ts|tsx|js|jsx|dart)$"
)

NUDGE = (
    "Coverage gate (Kiro enforce-coverage-80): if this task changed a service/app "
    "and you have not already confirmed >=80% line coverage, run "
    "`pnpm --filter @civitasone/<service> exec vitest run --coverage` on the "
    "touched package and add tests until lines >=80%. Also run typecheck/lint on "
    "the slice. If coverage was already verified this turn, ignore this nudge."
)


def main() -> None:
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        print("{}")
        return
    if data.get("status") != "completed":
        print("{}")
        return
    if int(data.get("loop_count") or 0) > 0:
        print("{}")
        return
    state = load()
    files = state.get("files") or []
    touched = [f for f in files if CODE_RE.search(str(f).replace("\\", "/"))]
    try:
        os.remove(STATE_PATH)
    except OSError:
        pass
    save({"files": [], "nudged": []})
    if not touched:
        print("{}")
        return
    print(json.dumps({"followup_message": NUDGE}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("{}")
