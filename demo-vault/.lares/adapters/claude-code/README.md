# Claude Code adapter

`settings.json` is installed as the vault's `.claude/settings.json` by `/setup`. It maps Claude Code hooks to `lares hook <event> --agent claude-code`. All logic lives in `lares hook`; the mapping is in `.lares/app/cli/src/adapters/claude-code.ts`.

| Claude Code hook | Matcher | `lares hook` event |
|---|---|---|
| `SessionStart` | all | `session-start` |
| `PreToolUse` | `Write`, `Edit`, `MultiEdit` (legacy), `NotebookEdit` | `pre-write` (blocks on failure: `onFailure: "block"`) |
| `PreToolUse` | `Bash`, `PowerShell` | `pre-bash` (blocks on failure) |
| `PostToolUse` | file tools | `post-write` |
| `Stop` | all | `turn-end` |

`onFailure` needs Claude Code 2.1.295 or later. Verified live with 2.1.332: a crash, a missing binary and a timeout each block the tool call. On older versions, a hook that crashes lets the tool call through; the Git hooks still apply at commit time.
