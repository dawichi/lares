# Agent Instructions — Lares

This file is the canonical instruction entry point for AI agents working on the Lares **upstream repository**. (Agents working inside a user's vault follow the vault's own `AGENTS.md`, which ships from `template/`.)

## Current state

See **"Current state"** at the top of [`work/TODO.md`](work/TODO.md): milestones done, what's next, blocking questions and known leftovers. A document section describes a component as existing only if it says it is implemented; do not describe anything as existing until it is merged and verified. When you implement something, update the relevant document from "proposed" to "implemented" and note any deviation.

## Read first

1. This file, including **"Agent safety rules"** below.
2. [`development.md`](development.md): setting up and verifying the repository (toolchains, the full local suite, self-tests, the privacy scan).
3. [`README.md`](README.md): documentation index.
4. [`project-standards.yml`](project-standards.yml): the standards contract (engineering-standards v0.6.0), compliance, exceptions and deferred work.
5. [`work/TODO.md`](work/TODO.md): the work queue. Pick work only from items marked `Ready` unless the user says otherwise.
6. The architecture documents and ADRs relevant to your change.

## Source of truth

| Topic | Location |
|---|---|
| Product scope, principles, critical journeys | [`product/vision.md`](product/vision.md) |
| System overview, components, technology | [`architecture/overview.md`](architecture/overview.md) |
| Vault layout, contract, modules, manifest | [`architecture/vault-and-contract.md`](architecture/vault-and-contract.md); normative contract in [`../spec/contract.md`](../spec/contract.md), module format in [`../spec/modules.md`](../spec/modules.md); module packages in [`../modules/`](../modules/) |
| Core library, CLI, hooks, agent adapters | [`architecture/core-cli-hooks.md`](architecture/core-cli-hooks.md) |
| Dashboard and web mode | [`architecture/dashboard.md`](architecture/dashboard.md) |
| Setup, upgrade, reset, propose, releases | [`architecture/distribution.md`](architecture/distribution.md) |
| Threat model and trust boundaries | [`security/threat-model.md`](security/threat-model.md) |
| Backup and recovery | [`operations/backup.md`](operations/backup.md) |
| Testing, CI, demo vault | [`quality/testing.md`](quality/testing.md) |
| Dependency budget | [`architecture/dependencies.md`](architecture/dependencies.md) |
| Durable decisions | [`decisions/README.md`](decisions/README.md) |
| Unresolved questions | [`questions.md`](questions.md) |
| Milestones and sequencing | [`delivery-plan.md`](delivery-plan.md) |
| Unfinished work | [`work/TODO.md`](work/TODO.md) |

## Non-negotiable rules for this repository

1. **Open source from the first commit.** Code, docs, comments, commit messages, fixtures and screenshots MUST read as impersonal technical material. Justify decisions on technical grounds. Never reference real people, employers, private projects or the origin story of the project.
2. **No real personal data, ever.** The only development and test data is `demo-vault/`, with an invented persona and an invented bank. Never read, import or model anything on a real vault.
3. **Commits and pushes follow the maintainer's grant.** A work item may be committed once its acceptance criteria and the full local suite pass (frozen install, check, typecheck, test, audit, privacy scan). After that, only `main` may be pushed to `origin`: never other refs, never `--mirror`, never a force push. Adding a remote, creating a release or a tag, or changing repository settings needs explicit approval.
4. **The core is runtime-agnostic.** `template/.lares/app/core/` MUST NOT import Bun, Node, Deno, `fs`, `path` or any browser/Tauri API. All I/O stays at the edges (CLI with Bun; desktop through Rust commands).
5. **Every dependency is copied into every user's vault.** Add a direct dependency only with a justification in [`architecture/dependencies.md`](architecture/dependencies.md) and, if significant, an ADR. Releases must be at least 14 days old (enforced by `bunfig.toml`; manual for GitHub Actions and the Bun version).
6. **The dashboard never writes to the vault** and has no network access. Do not add a write path, a network permission or a CDN asset to it.
7. **Hook logic lives only in `lares hook <event>` commands.** Agent adapters (Claude Code, Codex) are thin mappings. Anything that must always hold is enforced by Git hooks (the security floor).
8. **Tests are deterministic.** Inject the clock (`today`), the platform (path style, OS checks) and the filesystem. No network in unit tests.
9. **Test every behaviour change, including patch fixes.** Read [Change coverage](quality/testing.md#change-coverage) before implementation. Ship a reproducible regression test with each fix. Exercise new features through their user-visible outcome and check affected existing flows. Reviewers must identify missing coverage. Follow the [release checklist](quality/testing.md#release-checklist) before tagging, even for a one-line fix.

## Agent safety rules (maintainer)

Standing rules from the maintainer for every agent session. They hold even when a task seems to need an exception: stop and ask instead.

1. **Delete only inside your own scratch folder.** Outside it (the repository working tree, temp folders, home folders, other tools' state), never delete anything, even files or folders you created, such as a test run's leftovers. List exactly what is left and where, and report it; the maintainer cleans up. Changing tracked files through a commit of approved work is not a deletion in this sense; if unsure, ask.
2. **Never `git clean`, in any form** (`-x`, `-X`, `-d`, `-f`, `-n` included), and never bulk-delete ignored or untracked files. A private, untracked design file is excluded on purpose through `.git/info/exclude`: it must never be committed, copied from, deleted or moved, and `.git/info/exclude` must not be edited. Build output is removed only path by path, and only when the maintainer asks.
3. **A red `main` is fixed first.** Before pushing new work, check CI on `main` (`gh run list --branch main --limit 1`). If it is red, the next push is the fix; never push new work on top of a red `main`.
4. **Advisory ignores** follow the standing rule in [`architecture/dependencies.md`](architecture/dependencies.md) ("Advisory ignores"): add a dated ignore yourself only when the crate already has an approved one, the fix is under 14 days old and the reason shows Lares isn't exposed, then report it; otherwise ask.
5. **Never touch real user or machine state:** the real `~/.claude`, `~/.codex` and `~/.cargo`; the OS keychain, Secret Service or Credential Manager; the scheduler (`launchctl`, `systemctl`, `schtasks`, `crontab`, not even a dry run, outside CI); any existing Restic repository or password; any real vault; the maintainer's private notes. Tests use temporary HOMEs, fake credential stores and generated scheduler text, and test tags exist only in throwaway clones.
6. **Stop and ask before:** installing a Rust toolchain or any system package; anything that would need the real keychain, scheduler, home folder or a real backup target; any change to an ADR; a dependency beyond what the work item names; resolving a question the maintainer owns.
7. **Privacy:** everything committed is impersonal, the only persona is Robin Vale (fictional), and `.git/privacy-scan.sh` must pass before every commit ([`development.md`](development.md)). Its term list is private and never goes into the repository.
8. **Bun only** (never npm, npx or yarn), and no Bun scripts run from folders outside the workspace.

## Engineering conventions

- Package manager and runtime: **Bun**, pinned version, `bun.lock` committed. Never npm, npx or yarn.
- TypeScript strict, with every option required by TS-001, TS-009 and TS-010, plus `exactOptionalPropertyTypes`.
- Formatter and linter: **Biome**.
- Frontend: React + Vite, Tailwind CSS, Lucide icons.
- Desktop shell: Tauri v2 with a minimal Rust layer. `rustfmt` and `clippy -D warnings`.
- Path handling, line endings and OS-specific checks live behind small, unit-tested adapters, with tests that simulate Windows paths on Linux.

## Verification commands

Run from the repository root. CI runs the same commands on Linux (`.github/workflows/ci.yml`).

- Install: `bun install --frozen-lockfile` (fails if `package.json` and `bun.lock` disagree)
- Format, lint and links: `bun run check` (Biome on code, JSON and CSS, plus `scripts/check-links.ts` for relative Markdown links, the demo-vault sync, the crate age rule and the `cargo audit` ignore review dates). `bun run format` applies fixes.
  - **Biome runs with `--error-on-warnings`:** every finding fails the check, warnings included.
  - **Suppressions** are explicit `// biome-ignore <rule>: <reason>` comments on the line itself. Biome rejects a suppression without a reason. This is the same policy as `cargo audit`: deny everything, and allow only explicit ignores with a reason.
- Type-check: `bun run typecheck` (TypeScript 7, per-package configs; core has no runtime types, so any Bun, Node or DOM API fails here)
- Tests: `bun run test`. **Do not run a bare `bun test`:** Bun skips dot-directories such as `.lares/`, and the script passes the paths explicitly.
- Dependency audit: `bun audit --audit-level=high`
- Demo vault framework files: `bun run sync:demo` after changing anything in `template/.lares/` outside `app/` (`bun run check` fails on drift)
- CLI: `bun run lares --help`
- End-to-end setup (network; temporary HOME and a throwaway clone only): `bun run e2e:setup`
- End-to-end upgrade from a published release (same isolation): `bun run e2e:upgrade [vX.Y.Z ...]`
- Contract check: `bun run lares doctor --only contract --vault demo-vault` (exit 0 clean, 1 errors, 2 usage/environment; `--json` for machine output). The demo vault is a folder in this repository, not its own Git repository, so the safety checks are run on temporary vaults in tests instead
- Performance check: `bun run bench:doctor` (design-scale vault; budget in `docs/quality/testing.md`)
- Tests in `template/.lares/app/*/test/` ship to users' vaults and must be self-contained; upstream-only tests go in `tests/`.
- Desktop build, self-tests and the full local suite (`.git/full-suite.sh`): [`development.md`](development.md)

## Keeping documentation current

- Behavior or architecture change → update the matching architecture document in the same change (DOC-005).
- Durable architectural, security or policy decision → a new ADR in `decisions/`. Never edit an accepted ADR's decision; supersede it.
- A question you cannot resolve → add it to `questions.md` with an owner and next action. Do not decide it silently.
- Discovered work you are not doing now → a new item in `work/TODO.md`.
- Upstream changes that affect users' vaults → a migration guide in `migrations/` (from the first release on).

## Safe change boundaries

Changes need explicit approval when they touch: the threat model or trust boundaries, hook behavior, the dashboard's file allow-list or capabilities, the release or upgrade flow, the contract formats (they need a migration), or a new dependency. High-impact items stay `Proposed` or `Blocked` in the work queue until the maintainer approves them.
