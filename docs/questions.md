# Open Questions

Unresolved decisions. Each has an owner and a next action. When one is resolved, record the outcome (an ADR if durable, otherwise the relevant architecture document) and remove it here. **Maintainer** = the project maintainer. **Implementer** = the agent working on the linked item, who proposes an answer for the maintainer's approval.

| ID | Question | Blocks | Owner | Next action |
|---|---|---|---|---|
| Q-001 | Release authenticity: SSH-signed tags plus a published allowed-signers file, or another scheme? How do `/setup` and `/upgrade` verify it? | Publish gate | Maintainer | Decide before the first public release; write an ADR superseding nothing (new) |
| Q-010 | Dependency vulnerability response policy and the `SECURITY.md` contact channel (DEP-006, SEC-009) | Publish gate | Maintainer | Decide before going public |
| Q-015 | Contribution policy: DCO or CLA, PR acceptance before going public | Publish gate | Maintainer | Decide before going public |
| Q-019 | Code customization by agents: may an agent edit the dashboard's code (`.lares/app/desktop/ui/src/`) for a request that views and schemas can't meet? Today `lares hook pre-write` denies every write under `.lares/app/`, which the secret scan excludes. Options include an allowed, secret-scanned subtree declared in `CUSTOM.md`. Must fit `/upgrade`'s three-way merge and `/reset-app` (ADR 0010). Until then, prompts ask for views and schema changes only, and humans may edit the code by hand (LARES-044). Also revisit the v1 exception for built-in module pages (ADR 0015 amendment, LARES-050) | Agent-made dashboard code changes (M6, LARES-060) | Maintainer | Decide with LARES-060 |

## Resolved (2026-12-07)

| ID | Outcome | Recorded in |
|---|---|---|
| Q-018 | Agenda decided 2026-12-07. (1) Sources are declared by the schema annotation `lares:agenda` on date fields, not `module.yaml`. Doctor validates it, and an unknown `lares:*` keyword is an error. (2) Core owns an `events` dataset; `reminders` and `loops` are unchanged. (3) `lares today` is the "today" slice of the one core agenda query. (4) A chronological list by default, a kanban for status-bearing items, and a month grid after v1. (5) Yearly, monthly and weekly recurrence only, with required dates and optional local times. Conflicts resolved: un-prefixed datasets are vault-owned, like the core registries; core's reserved names are listed in the spec; `schema.reserved-name` covers collisions; a new reserved name is a breaking change that `/upgrade` stops on | [spec/contract.md](../spec/contract.md) |
| Q-014 | Desktop build targets: macOS 13+, Windows 10 22H2 and 11 (WebView2), Ubuntu 22.04+, Debian 12+, Fedora 40+ (webkit2gtk 4.1, required by Tauri v2) | [architecture/dashboard.md](architecture/dashboard.md) |
| Q-003 | Demo persona "Robin Vale" | [quality/testing.md](quality/testing.md) |
| Q-006 | Restic password via the OS credential store (`RESTIC_PASSWORD_COMMAND`) | [operations/backup.md](operations/backup.md) |
| Q-007 | Provenance proposal approved | [architecture/vault-and-contract.md](architecture/vault-and-contract.md) |
| Q-008 | ≈50k rows, 5k notes, `doctor --staged` < 2 s | [quality/testing.md](quality/testing.md) |
| Q-009 | ADR 0017 accepted with a 2-retry cap and recorded-paths-only staging | [decisions/0017](decisions/0017-turn-end-auto-commit.md) |
| Q-005 | Demo-vault framework files are generated from `template/.lares/` (except `app/`) by `bun run sync:demo`, with a drift check in `bun run check` | [architecture/overview.md](architecture/overview.md) |
| Q-012 | `@cfworker/json-schema` pinned to 4.1.6 behind `core/src/json-schema.ts`; a permanent runtime CSP test | [ADR 0016](decisions/0016-eval-free-validation.md), [dependencies](architecture/dependencies.md) |
| Q-004 | Table Schema subset approved as specified. Cross-module foreign keys only when the referencing module declares the target module in `module.yaml` `depends` (`schema.undeclared-dependency` otherwise) | [spec/contract.md](../spec/contract.md) |
| Q-013 | Implementer rule set: synced-folder signatures, FDE probes per OS (unknown is a warning), and the documented detection limits | [security/platform-checks.md](security/platform-checks.md) |
| Q-017 | Implementer rule set: private keys, issuer-prefixed tokens, checksum-verified IBANs and cards, password assignments; masked references never match; no inline suppression; `sources/` gets credential rules only | [security/secret-scan.md](security/secret-scan.md) |
| Q-002 | Skills stay in `.lares/skills/<name>/`. Claude Code reads `.claude/skills/<name>/SKILL.md` and Codex reads `.agents/skills/<name>/SKILL.md` (scanned from the working directory up to the repo root); both follow a symlinked skill folder. `/setup` creates per-skill symlinks, or pointer folders where symlinks are unavailable (LARES-031) | [architecture/core-cli-hooks.md](architecture/core-cli-hooks.md) |
| Q-011 | ADR 0015 accepted after review of media-log. The area `AGENTS.md` is an upstream file (lock and 3-way merge); scaffold data stays user-owned; skills, views, UI and importers are deferred with named milestones | [decisions/0015](decisions/0015-module-package-format.md) |
| Q-016 | One repository version plus a per-module version | [architecture/distribution.md](architecture/distribution.md) |
