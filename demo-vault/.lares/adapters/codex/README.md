# Codex adapter

`hooks.json` is installed as the vault's `.codex/hooks.json` by `/setup`. Codex runs project hooks only after the user trusts the project and reviews the hooks (`/hooks`); trust is tied to each hook's hash, so `/upgrade` changing this file asks for review again. All logic lives in `lares hook`; the mapping is in `.lares/app/cli/src/adapters/codex.ts`.

| Codex hook | Matcher | `lares hook` event |
|---|---|---|
| `SessionStart` | all | `session-start` |
| `PreToolUse` | `apply_patch` | `pre-write` (paths and added lines parsed from the patch; an unreadable patch is denied) |
| `PreToolUse` | `Bash` | `pre-bash` |
| `PostToolUse` | `apply_patch` | `post-write` |
| `Stop` | all | `turn-end` |

**Failing closed.** Codex lets a tool call through when a hook fails. `hook.sh` turns every failure of a `pre-*` hook (no Bun, a crash, empty or malformed output) into exit 2 with a reason, which Codex treats as a block, and the `hooks.json` command adds the same fallback if the wrapper itself can't run. A **timeout** still lets the call through (30 s here, against a cold start of about 0.1 s); the Git hooks still check everything at commit time. Codex's source has an undocumented `on_failure` block policy; adopt it if Codex documents it.

**Windows:** not verified. Codex starts hook commands through a shell; whether a POSIX `sh` is available for `hook.sh` on Windows must be checked before the repository goes public (a PowerShell wrapper set through `command_windows` may be needed).
