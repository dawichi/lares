#!/bin/sh
# Codex hook wrapper (LARES-021). Codex lets a tool call through when a hook fails (any exit other than
# 0 and 2, a command that can't start, invalid output). This wrapper fails closed instead: any failure of
# `lares hook` on a pre-* event becomes exit 2 with a reason on stderr, which Codex treats as a block.
# On the other events a failure is reported as a JSON systemMessage and never blocks or loops.
# Usage: hook.sh <lares-hook-event>   (payload on stdin)
event="$1"
fail() {
  case "$event" in
    pre-write|pre-bash) echo "lares: $1 The tool call is blocked (fail closed)." >&2; exit 2 ;;
    *) printf '{"systemMessage":"lares hook %s failed: %s"}\n' "$event" "$1"; exit 0 ;;
  esac
}
root=$(git rev-parse --show-toplevel 2>/dev/null) || fail "not inside the vault's Git repository."
command -v bun >/dev/null 2>&1 || fail "Bun is not on PATH. Install the Bun version pinned in .lares/manifest.yaml."
out=$(bun "$root/.lares/app/cli/src/main.ts" hook "$event" --agent codex --vault "$root")
code=$?
[ "$code" -eq 2 ] && { [ -n "$out" ] && echo "$out" >&2; fail "lares rejected the hook input."; }
[ "$code" -eq 0 ] || fail "lares exited with code $code."
case "$out" in
  "{"*"}") printf '%s\n' "$out" ;;
  *) fail "lares returned empty or malformed output." ;;
esac
