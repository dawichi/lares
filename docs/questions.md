# Open Questions

Unresolved decisions. Each has an owner and a next action. When one is resolved, record the outcome (an ADR if durable, otherwise the relevant architecture document) and remove it here. **Maintainer** = the project maintainer. **Implementer** = the agent working on the linked item, who proposes an answer for the maintainer's approval.

| ID | Question | Blocks | Owner | Next action |
|---|---|---|---|---|
| Q-001 | Release authenticity: SSH-signed tags plus a published allowed-signers file, or another scheme? How do `/setup` and `/upgrade` verify it? | Publish gate | Maintainer | Decide before the first public release; write an ADR superseding nothing (new) |
| Q-002 | How does Codex discover vault skills (`.lares/skills/*/SKILL.md`)? Is a mirror or link into a Codex-specific folder needed, and likewise for Claude Code (`.claude/skills/`)? | LARES-020/021 | Implementer | Verify against each agent's official docs; prefer generated pointer files over copies |
| Q-004 | Exact Frictionless Table Schema subset (listed in vault-and-contract.md). Are cross-module foreign keys allowed in v1? | LARES-004 | Implementer → Maintainer | Propose the final subset in `spec/contract.md` with fixtures |
| Q-005 | How `demo-vault/.lares/` relates to `template/.lares/` without duplicated source (workspace link, generated install via the `/setup` code path, or symlinks) | LARES-002 | Implementer | Prototype in LARES-001/002; the preferred option is to generate the demo vault's framework files from `template/` with a script and check them |
| Q-010 | Dependency vulnerability response policy and the `SECURITY.md` contact channel (DEP-006, SEC-009) | Publish gate | Maintainer | Decide before going public |
| Q-011 | Accept ADR 0015 (module package format) | LARES-030 | Maintainer | Review after media-log is built |
| Q-012 | Which eval-free JSON Schema validator (ADR 0016) | LARES-004 | Implementer | Benchmark the candidates against the needed draft 2020-12 subset |
| Q-013 | Platform detection limits: Windows Home FDE without admin rights, Linux FDE heuristics, the list of synced-folder signatures | LARES-010 | Implementer | Document what is detectable; warn when unknown |
| Q-014 | Supported OS versions and Linux distributions for the desktop build (webkit2gtk version) | LARES-040 | Maintainer | Decide in M4 |
| Q-015 | Contribution policy: DCO or CLA, PR acceptance before going public | Publish gate | Maintainer | Decide before going public |
| Q-017 | Secret-scan rule set and handling of deliberate masked references ("ends in 1234") | LARES-013 | Implementer | Propose rules with true- and false-positive fixtures |

## Resolved (2026-12-07)

| ID | Outcome | Recorded in |
|---|---|---|
| Q-003 | Demo persona "Robin Vale" | [quality/testing.md](quality/testing.md) |
| Q-006 | Restic password via the OS credential store (`RESTIC_PASSWORD_COMMAND`) | [operations/backup.md](operations/backup.md) |
| Q-007 | Provenance proposal approved | [architecture/vault-and-contract.md](architecture/vault-and-contract.md) |
| Q-008 | ≈50k rows, 5k notes, `doctor --staged` < 2 s | [quality/testing.md](quality/testing.md) |
| Q-009 | ADR 0017 accepted with a 2-retry cap and recorded-paths-only staging | [decisions/0017](decisions/0017-turn-end-auto-commit.md) |
| Q-016 | One repository version plus a per-module version | [architecture/distribution.md](architecture/distribution.md) |
