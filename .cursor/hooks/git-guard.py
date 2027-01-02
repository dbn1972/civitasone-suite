#!/usr/bin/env python3
"""Gate dangerous git: no commits/pushes to main, no reset --hard on shared/main, warn on git add ."""
from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys

SHARED_ROOTS = {
    "/home/ec2-user/CivitasOne/civitasone-suite",
}
PROTECTED_BRANCHES = {"main", "master"}


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload))
    sys.stdout.flush()


def parse_git(command: str):
    try:
        tokens = shlex.split(command, posix=True)
    except ValueError:
        tokens = command.split()
    i = 0
    while i < len(tokens) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", tokens[i]):
        i += 1
    while i < len(tokens) and tokens[i] in {"sudo", "nice", "nohup", "command", "time", "env"}:
        i += 1
        while i < len(tokens) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", tokens[i]):
            i += 1
    if i >= len(tokens) or os.path.basename(tokens[i]) != "git":
        return None, []
    i += 1
    cwd_override = None
    args = []
    while i < len(tokens):
        t = tokens[i]
        if t == "-C" and i + 1 < len(tokens):
            cwd_override = tokens[i + 1]
            i += 2
            continue
        if t.startswith("--git-dir=") or t.startswith("--work-tree="):
            i += 1
            continue
        if t in {"--git-dir", "--work-tree"} and i + 1 < len(tokens):
            i += 2
            continue
        args.append(t)
        i += 1
    return cwd_override, args


def git_out(git_args: list[str], cwd: str | None) -> str | None:
    try:
        proc = subprocess.run(
            ["git", *git_args],
            cwd=cwd or None,
            capture_output=True,
            text=True,
            timeout=3,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0:
        return None
    return proc.stdout.strip()


def main() -> None:
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        emit({"permission": "allow"})
        return
    command = data.get("command") or ""
    cwd = data.get("cwd") or os.getcwd()
    override, args = parse_git(command)
    if not args:
        emit({"permission": "allow"})
        return
    if override:
        git_cwd = override if os.path.isabs(override) else os.path.abspath(os.path.join(cwd, override))
    else:
        git_cwd = cwd
    branch = git_out(["rev-parse", "--abbrev-ref", "HEAD"], git_cwd) or ""
    toplevel = git_out(["rev-parse", "--show-toplevel"], git_cwd) or ""
    sub = args[0]
    rest = args[1:]
    on_protected = branch in PROTECTED_BRANCHES
    roots = {toplevel.rstrip("/"), os.path.abspath(git_cwd).rstrip("/")}
    shared = bool(roots & SHARED_ROOTS)

    if sub == "reset" and "--hard" in rest:
        if on_protected or shared:
            emit(
                {
                    "permission": "deny",
                    "agent_message": "Denied: git reset --hard on main or a shared worktree. Sync with git fetch && git merge --ff-only origin/main.",
                    "user_message": "Blocked git reset --hard on main/shared worktree.",
                }
            )
            return
        emit(
            {
                "permission": "ask",
                "agent_message": "git reset --hard discards uncommitted work. Confirm this worktree is exclusively yours.",
                "user_message": "Confirm git reset --hard; it discards local changes.",
            }
        )
        return

    if sub in {"commit", "merge", "rebase", "cherry-pick"} and on_protected:
        emit(
            {
                "permission": "deny",
                "agent_message": "Denied: never commit/merge/rebase on main. Use an ai/* or fix/* worktree branch.",
                "user_message": "Blocked git write on main/master.",
            }
        )
        return

    if sub == "push":
        blob = " ".join(rest)
        pushes_main = bool(
            re.search(r"(^|[\s:])(origin\s+)?(main|master)(\s|$|:)", blob)
            or "HEAD:main" in blob
            or "HEAD:master" in blob
            or "refs/heads/main" in blob
            or "refs/heads/master" in blob
        )
        if on_protected or pushes_main:
            emit(
                {
                    "permission": "deny",
                    "agent_message": "Denied: never push to main/master.",
                    "user_message": "Blocked push to main/master.",
                }
            )
            return

    if sub == "add":
        if "-A" in rest or "--all" in rest or "." in rest or "*" in rest:
            emit(
                {
                    "permission": "ask",
                    "agent_message": "Do not use git add . / -A. Stage explicit paths only so other agents' files are not swept in.",
                    "user_message": "git add . / --all is discouraged; stage explicit paths.",
                }
            )
            return

    emit({"permission": "allow"})


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # fail closed: this hook has failClosed true
        emit(
            {
                "permission": "deny",
                "agent_message": f"git-guard crashed; refusing git command ({exc}).",
                "user_message": "git-guard hook failed; command blocked.",
            }
        )
