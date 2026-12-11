# Open Questions

Unresolved decisions. Each has an owner and a next action. When one is resolved, record the outcome (an ADR if durable, otherwise the relevant architecture document) and remove it here. **Maintainer** = the project maintainer. **Implementer** = the agent working on the linked item, who proposes an answer for the maintainer's approval.

| ID | Question | Blocks | Owner | Next action |
|---|---|---|---|---|
| Q-020 | Should security-relevant upgrade approvals require human presence through a hardware key or an OS biometric prompt? | None (post-v1) | Maintainer | Revisit the terminal accident guard and enrollment and recovery requirements after v1 ([ADR 0018](decisions/0018-release-authenticity-and-review.md)) |

## Resolved (2026-12-11)

| ID | Outcome | Recorded in |
|---|---|---|
| Q-010 | Vulnerabilities are reported only through GitHub private vulnerability reporting; there is no public security email. Response policy: best effort, acknowledgement within 7 days, no bounty. Dependency advisories follow the same channel and the existing CI gates (DEP-006, SEC-009) | [`SECURITY.md`](../SECURITY.md), [dependencies](architecture/dependencies.md) |
| Q-001 (revisited) | Releases are not signed for the beta: no allowed-signers file or fingerprints. Setup pins the named tag's commit that the user's agent reviewed, upgrades move only to a named newer tag, and the agent reviews Lares's own code before installing and every change before upgrading. The 2026-12-08 outcome below is superseded for signing | [ADR 0021](decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md) |
| Q-015 | Contributions use the DCO (`Signed-off-by:`), no CLA. No pull requests are accepted until v1; issues and discussions are welcome | [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`.github/pull_request_template.md`](../.github/pull_request_template.md) |

Also decided by the maintainer on 2026-12-11 (not a listed question): **Windows is experimental in v0.1** and does not block publishing. macOS is the supported platform; Linux and Windows are experimental. The Windows checks moved from the publish gate (LARES-080) to LARES-081, and CI has a non-required Windows job. The Linux checks that need a person moved the same way to LARES-082 (LARES-067). The maintainer also accepted that the history's commit authorship becomes public (no rewrite). Recorded in [`delivery-plan.md`](delivery-plan.md) and [`work/TODO.md`](work/TODO.md).

## Resolved (2026-12-08)

| ID | Outcome | Recorded in |
|---|---|---|
| Q-001 | Signed release tags, a pinned signer file, and signer rotation authorized by a current key (signing superseded by ADR 0021 on 2026-12-11). | [ADR 0018](decisions/0018-release-authenticity-and-review.md) |
| Q-019 | Agent app customizations stay declarative. The built-in finance-ledger UI remains the v1 exception. | [ADR 0018](decisions/0018-release-authenticity-and-review.md) |

## Resolved (2026-12-07)

| ID | Outcome | Recorded in |
|---|---|---|
| Q-018 | Agenda decided 2026-12-07. (1) Sources are declared by the schema annotation `lares:agenda` on date fields, not `module.yaml`. Doctor validates it, and an unknown `lares:*` keyword is an error. (2) Core owns an `events` dataset; `reminders` and `loops` are unchanged. (3) `lares today` is the "today" slice of the one core agenda query. (4) A chronological list by default, a kanban for status-bearing items, and a month grid after v1. Amended 2026-12-08 (maintainer, LARES-062): the month calendar ships now, and the board groups open items by time (Overdue, Today, This week, Later) with the source type on each card instead of one board per status-bearing source; the default view is a setting. (5) Yearly, monthly and weekly recurrence only, with required dates and optional local times. Conflicts resolved: un-prefixed datasets are vault-owned, like the core registries; core's reserved names are listed in the spec; `schema.reserved-name` covers collisions; a new reserved name is a breaking change that `/upgrade` stops on | [spec/contract.md](../spec/contract.md) |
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
