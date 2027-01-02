#!/usr/bin/env python3
"""Inject Kiro-style askAgent checks after Write/StrReplace on matching paths."""
from __future__ import annotations

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import add_file, load, save  # noqa: E402

CHECKS = [
    (
        "routes",
        re.compile(r"(^|/)(routes|-routes|-route)\.ts$"),
        "AuthZ/CQRS check (Kiro authz-guard): (1) Every POST/PUT/PATCH/DELETE must call requireRole() or requirePermission() - flag resolveContext-only handlers. (2) Approve/reject must enforce approver != submitter (SoD). (3) GET userId params must scope to ctx.actorId or admin (IDOR). (4) Mutations: zod -> queue.publish -> 202; no DB writes in the route. Report line numbers. If endpoints changed, update docs/api/.",
    ),
    (
        "consumer",
        re.compile(r"(^|/)(consumer|worker)\.ts$"),
        "CQRS wiring check (Kiro verify-consumer-wiring): (1) topics.ts COMMANDS each have queue.subscribe() in a consumer. (2) registerXxxConsumers is called from worker.ts. (3) Every 202 command has a subscriber that persists. (4) markProcessed is first in the transaction. Flag dead publish-with-no-consumer paths.",
    ),
    (
        "money",
        re.compile(
            r"(^|/)(payments/|billing/|checkout[^/]*\.ts$|dunning[^/]*\.ts$)"
        ),
        "Money-path check (Kiro money-path-integrity): (1) No 200/201/202 without queue.publish to a registered consumer. (2) Amounts are BigInt paise, not float. (3) Payment signature verify BEFORE credit. (4) Dunning must re-attempt the charge. Flag success-without-persist.",
    ),
    (
        "migration",
        re.compile(r"(^|/)migrations/[^/]+\.sql$"),
        "Migration safety (Kiro validate-migration): additive + IF NOT EXISTS; no DROP TABLE/COLUMN, ALTER TYPE, TRUNCATE, DELETE FROM without approval; lock_timeout before ALTER; RLS+FORCE RLS on new tenant tables; sequence = max+1. Compatible with the module schema.ts.",
    ),
    (
        "schema",
        re.compile(r"(^|/)schema\.ts$"),
        "Schema check (Kiro update-db-schema + pii-encryption): if columns/types changed, add the next additive migration. PII (pan, aadhaar, bankAccount, ifsc, phone, mobile, contact email) must use encryptedText(), not text/varchar.",
    ),
]


def tool_path(data: dict) -> str:
    inp = data.get("tool_input") or {}
    if isinstance(inp, str):
        try:
            inp = json.loads(inp)
        except json.JSONDecodeError:
            return ""
    if not isinstance(inp, dict):
        return ""
    return inp.get("path") or inp.get("file_path") or ""


def main() -> None:
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        print("{}")
        return
    path = tool_path(data)
    add_file(path)
    if not path:
        print("{}")
        return
    norm = path.replace("\\", "/")
    state = load()
    nudged = state.setdefault("nudged", [])
    notes = []
    for key, pattern, prompt in CHECKS:
        token = f"{key}:{norm}"
        if pattern.search(norm) and token not in nudged:
            nudged.append(token)
            notes.append(prompt)
    if notes:
        save(state)
        print(json.dumps({"additional_context": " ".join(notes)}))
        return
    print("{}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("{}")
