# Testing and CI Strategy

**Status:** M1 implemented: unit, property, contract-fixture and CLI integration tests run with `bun run test`; Linux CI runs on every push (first run green on 2026-12-07). E2E and install tests are still proposed.

## Demo vault

`demo-vault/` holds fictional data for Robin Vale, an illustrator with salaried and freelance work, using the invented Demo Bank. It is the only vault used for development, landing screenshots and guide examples (Decided, [0003](../decisions/0003-upstream-repository-and-demo-vault.md)). Invalid cases live in separate fixtures. The demo must pass the contract check with zero warnings and errors.

The rehearsal contains twelve full months, December 2025 through November 2026, plus early December entries around the anchor date, 2026-12-08. [Generate it](../../scripts/generate-demo-vault.ts) with `bun run generate:demo`. The output is deterministic and `bun run check` compares generated files to the working tree. Keep narrative prose under [the rehearsal fixtures](../../scripts/fixtures/rehearsal) and dates and structured values in the generator. The original immutable December bank export is an input. Run `bun run sync:demo` separately to refresh the copied framework and modules.

The dashboard self-tests use a Git copy of the full rehearsal, including the chart placements and budget drill-down. The [small finance baseline](../../fixtures/finance-baseline) keeps the original exact-value budget and reconciliation tests independent of the rehearsal volume. See [rehearsal gaps](../product/rehearsal-gaps.md) and [commands](../development.md#9-rehearse-the-demo-and-setup).

## Performance budgets (Decided)

Design scale: about 50k dataset rows (for example ten years of transactions) and about 5k notes per vault. Budget: `lares doctor --staged` under 2 s at that scale on a recent laptop.

Measured 2026-12-07 on an Apple M4 laptop (Bun 1.4.4):

| Vault and check | Files | In-process | Wall clock incl. Bun startup |
|---|---|---|---|
| `demo-vault/`, contract | 22 | 8 ms | about 30 ms |
| Design-scale vault (`bun run bench:doctor`: 50k dataset rows, 5k typed notes), `doctor --only contract` on the working tree | 5,022 | 276 ms | 295–320 ms |
| Same vault, `doctor --staged` (the pre-commit path: contract on the Git index plus every safety check) | 5,022 | 562 ms | 580–640 ms |

The pre-commit check at design scale is about 3× under the budget. Re-measure with `bun run bench:doctor` after changes to parsing or validation.

On 2026-12-08, the rehearsal ledger had 976 transactions. On an Apple M4 with Bun 1.4.4, five contract-doctor runs took 29–31 ms in-process and 50–60 ms wall clock. Three self-test runs per mode reached Agenda in 115–121 ms from React mount in desktop and 102–114 ms in web mode. These numbers include snapshot loading and the self-test's 50 ms poll interval. Since LARES-062 the Raw data table pages through every row, newest first, so no record is hidden.

**Dashboard UI checks (LARES-062).** Pure presentation logic has unit tests in `desktop/ui/test/` (agenda board and month grid, date formats, link resolution, table queries, and WCAG AA contrast of every token pair read from `styles.css`). Both self-tests cover every page, the sidebar, dialogs, menus, tooltips, toasts and settings persistence, the bundled fonts, the agenda item sheet and the chart theme (LARES-063), area tabs, table/stat/board views with their record sheet, the chart defaults on Car costs by kind, status colours and calendar pills (LARES-064), and fail on any CSP violation or injected `<style>` element. That full walkthrough asserts the demo vault's content, so it runs only on the demo vault; on any other vault, such as a fresh one from `/setup`, `--self-test` runs the checks every vault passes (startup, every page every vault has, local folder scope, settings, CSP), bounded well inside the app's 120 s limit (LARES-067, `desktop/ui/src/self-test-scope.ts` and its test). `selftest:desktop` runs both: the demo copy and a fresh vault built from the template. `desktop/ui/test/chart-theme.test.ts` checks the theme's rules on plain specs, and `desktop/ui/test/chart-tooltip.test.ts` the chart tooltip's text-only content, limits, placement and dismissal against a stand-in document (v0.4.7). The demo walkthrough hovers a real Vega mark and checks text-only rendering, dismissal and thumbnail suppression. It also checks Back and Escape after expansion. A temporary copy sets area and view order and a tinted icon for checks in both themes. Screenshot generation skips these fixture changes. `scripts/dashboard-screenshots.ts` captures every page in light and dark mode at 1440×900 in a headless Chrome or Chromium (`LARES_CHROME`), on a Git copy of the demo vault, for a design review; it is a review aid, not part of the suite.

**Web self-test report channel (v0.4.7, test-only).** The web self-test's full walkthrough reports 100+ checks, more than a request line carries (Bun rejected a 16 KiB query with 431 before reaching the server), so the UI sends them as a body: `PUT /api/self-test-report` with `Content-Type: application/json`, through the same `web()` helper that saves settings (`desktop/ui/src/ipc.ts`). `lares serve` accepts that request **only when started with `selfTest: true`** (`scripts/selftest-web.ts`). It keeps the same token, `Host`, `Origin` and `Sec-Fetch-Site` rules, and then checks the body: a JSON array of one or more checks, each exactly `{ name, ok, detail }` (non-empty string, boolean, string), at most 5000 checks, 4 MiB in all (read with a cap, so a body without a declared length is cut off too), names up to 1000 and details up to 64 KiB characters. Any other body is refused (415, 400 or 413) and delivers nothing. An accepted report is resolved in memory for the harness and never written to disk. Normal mode is unchanged: the route is not a PUT target (405 like every other write, `Allow: GET`), and `GET /api/self-test-report` stays an unknown API (404); the report's old query-string form is gone. No limit was lowered and no check dropped. `cli/test/serve-self-test.test.ts` covers a report over 32 KiB, the normal-mode refusal, auth and the invalid-request cases.

## Where tests live

- `template/.lares/app/*/test/`: **self-contained** unit tests. They are copied into every user's vault with the app, so they must not reference `fixtures/`, `demo-vault/` or anything else that only exists upstream.
- `tests/`: **upstream-only** tests: contract fixtures, the demo vault, the issue catalog, and CLI integration (spawning `lares doctor` on composed fixture vaults in temp dirs). Shared helpers are in `tests/helpers.ts`.
- `scripts/*.test.ts`: tests for repository scripts and the Biome architecture rules.

## Test layers (TEST-001)

| Layer | Scope | Tooling |
|---|---|---|
| Unit | Core parsers, schema subset, snapshot, `today` (injected clock), secret rules, path adapters (POSIX and Windows inputs on Linux), CSV mapping engine | `bun test`, `fast-check` for parsers |
| Contract fixtures | `fixtures/invalid/*`: each file produces exactly the expected `DataIssue` codes | `bun test` |
| CLI integration | `doctor` on every composed fixture vault and the demo vault (`tests/cli-doctor.test.ts`); safety checks on temporary Git vaults (`cli/test/safety.test.ts`); `today`, `build`, `hook *` including commit and push blocking (M2) | `bun test` with temp dirs |
| Secret-scan fixtures | True and false positives per rule (`fixtures/secrets/`, rules in [`../security/secret-scan.md`](../security/secret-scan.md)) | `bun test` |
| `upstream.lock` and the shim | Lock rules with an injected hash (`core/test/lock.test.ts`); a shell edit to `.lares/app/` reported by `doctor`, a CRLF checkout not reported, CUSTOM.md declarations, missing lock; the shim run from another directory, without Bun and with a wrong Bun; only setup, upgrade and reset-app may call the lock writer (`cli/test/lock-shim.test.ts`). Test vaults are locked like a real install | `bun test` |
| Modules | The install planner on synthetic packages (`core/test/module-install.test.ts`); the real `modules/media-log/` package against the demo vault and into an empty template vault (`tests/module-install.test.ts`); module fixtures (mismatch, incompatible, provides missing, unknown module) in `fixtures/` | `bun test` |
| `today` and `build` | Core report and derivations on a small vault with an explicit date (`core/test/today.test.ts`); CLI with an injected clock and timezone, recent commits, `build` refusals (Git doesn't ignore `derived/`, symlinked `derived`, no repository) and byte-identical rebuilds (`cli/test/today-build.test.ts`). Core never reads the wall clock: the purity test rejects `Date.now()` and `new Date()` there | `bun test` |
| Agent adapters | Payload → event and decision → output tables per agent (`fixtures/adapters/`, built from the documented shapes, not recorded live); Codex payloads recorded live with codex-cli 0.172.0 (re-record when Codex changes); the `settings.json` and `hooks.json` command strings run through `sh` end to end, including the Codex wrapper failing closed when Bun is missing or lares crashes or prints nothing (`cli/test/claude-code-adapter.test.ts`, `cli/test/codex-adapter.test.ts`) | `bun test` |
| Git floor | Real commits in temporary vaults with the real hook scripts: a valid commit passes; an invalid registry row, an IBAN and a staged source deletion are blocked; a push to an explicit URL fails; a missing Bun fails loudly; turn-end through the real floor (`cli/test/git-floor.test.ts`) | `bun test` |
| Hook commands | pre-write, pre-bash policy table, post-write, turn-end in temporary Git vaults (success, blocked with continue, give-up after 2 retries, user edits kept out), session-start (`cli/test/hook.test.ts`, `core/test/bash-policy.test.ts`) | `bun test` |
| Platform fixtures | Recorded probe output for synced folders, FDE and source history (`fixtures/platform/`, rules in [`../security/platform-checks.md`](../security/platform-checks.md)) | `bun test` on Linux for all three OSes |
| Allow-list conformance | One case table run against both the Rust commands and the `lares serve` API | `cargo test` + `bun test` |
| External-link conformance (LARES-065) | `fixtures/conformance/external-links.json`: which URLs the desktop opener accepts (Rust) and how the Markdown viewer shows them as chips (TS); `tests/dashboard-links.test.ts` keeps both CSPs free of remote origins | `cargo test` + `bun test` |
| Settings conformance (v0.5.0) | `fixtures/conformance/settings.json` also holds per-folder keys `b.<16 hex>.hide` and `.start` (valid lists and routes, `settings` as a hidden page, repeats, empty and malformed lists, a fourth segment, `..`, uppercase, 64- and 65-character segments, scopes of the wrong length or case, unknown per-folder settings, non-string values). The same cases run in Rust (`settings_conformance.rs`, plus direct `check_brain_entry` checks) and TS (`cli/test/serve-settings.test.ts`, core `brain-settings.test.ts`) | `cargo test` + `bun test` |
| Sidebar, area pages and local choices (v0.5.0) | Core: `sidebar.test.ts` (reading, doctor warnings), `area-pages.test.ts` (fences, nesting, columns, unknown, misplaced and repeated views), `brain-settings.test.ts`. Dashboard, in `desktop/ui/test/`: `sidebar-model`, `sidebar-prompts` (wording, hostile route and label), `start-route`, `local-settings` (limits, other folders untouched), folder scope, `area-page-model`, `dashboard-search`, `page-outline`, `scroll-fade`, and `view-groups` for the Views search and groups. All are pure: no DOM, no network | `bun test` |
| E2E (M4) | Dashboard critical views on the demo vault | Playwright against web mode, Tauri smoke test on macOS |
| Install (M3) | **Implemented (LARES-031):** `bun run e2e:setup` (CI): a throwaway clone of the repository (working tree included, `origin` removed) with a local tag; `lares setup` into a temporary `HOME` with isolated Git config, XDG dirs and Bun cache; then 19 setup checks (doctor clean through the `lares` forwarder, no remote, one commit, adapters, skill links, lock, push refused, refusals). Then 13 backup checks (LARES-032) with the pinned Restic (`LARES_E2E_RESTIC`; CI downloads it and verifies its SHA-256): `init` and `run` to a repository in the temporary directory with a throwaway password in a test store outside the vault, an independent restore compared with the vault byte for byte, doctor's missing and stale findings, the schedule written but not activated, and no password in any vault file or output. The temporary directory is deleted at the end. Refusals that need no network are in `tests/setup.test.ts` | Script (network) |

| Evolution (M6) | The setup and backup E2E also verifies, in a throwaway clone with annotated test tags (releases are unsigned, ADR 0021), that setup installs only the reviewed commit (`--commit`) and records it, that upgrade names the recorded and target commits and the diff to review and refuses a lightweight tag, a two-tag merge preserving a local customization, reserved-name and merge conflict stops, stale plans, terminal-only approval, rollback after a failed doctor check, selective reset and a local proposal patch that applies to upstream. Proposal unit tests cover privacy findings, draft review, non-framework paths and stale export digests. | `bun run e2e:setup`, `bun run test` |

Determinism (TEST-003): no wall-clock time (inject `Clock`), no network, no dependence on the host's Git config (tests set `user.name`, `core.hooksPath` and `init.defaultBranch` explicitly).

## CI (Decided scope: Linux-only while private)

GitHub Actions on every push and PR, configured in `.github/workflows/ci.yml`:

- **Linux (required once branch protection exists):** `bun install --frozen-lockfile`, `bun run check` (Biome with `--error-on-warnings`, links, demo sync, crate age, licenses, audit-ignore review dates), typecheck, `bun run test`, `bun audit --audit-level=high`, `lares doctor --only contract --vault demo-vault`, the end-to-end setup and backup test; and the desktop path rules (fmt, clippy, tests), crate age and `cargo audit`.
- **macOS and Linux, public only (LARES-090):** `validate-macos` (typecheck, tests, doctor, the end-to-end test) and `desktop` (the UI and Tauri builds, `selftest:desktop` and `selftest:web`; Linux under `xvfb`). They run only when the repository is public, or on a manual run (`workflow_dispatch`).
- **Windows, experimental (LARES-081):** tests, the UI and Tauri builds and `--self-test`, with `continue-on-error`: never required, and a failure doesn't fail the run.

Branch protection (required checks, CI-004) is not available for private repositories on the current plan; the maintainer sets it up after the switch to public ([maintainer-only steps](../delivery-plan.md#maintainer-only-steps-in-order)). Least-privilege `permissions: contents: read`, job timeouts, Bun cache (CI-005/006).

**Deferred:** a macOS and Windows matrix, including Tauri builds, switches on when the repository goes public (Actions minutes become free). Until then macOS is verified locally during development, and Windows support is kept cheap through tested adapters.


## Focused evolution tests

The digest and classification tests run against the review planner and the pre-bash entry point. Release-object and merge tests use throwaway clones with annotated test tags and fixed Git timestamps, with no network. Git is required to exercise object types, tag aliases, a tag moved after the review (`tests/release.test.ts`) and the real three-way merge. `tests/setup.test.ts` also checks that the pre-install review in `setup/SETUP.md` names only existing paths and covers every file under the CLI, hooks, wrappers and adapters. The interruption test injects a process failure after vault writes and a failed HEAD check, verifies the retained marker, then follows the documented manual recovery and retries. Build and install are stubbed there. The setup E2E covers the installed CLI, Git floor and Restic. Native desktop builds and self-tests run separately.

Linux GitHub Actions runs the frozen install, check, typecheck, Bun tests and audit, contract check, setup/backup/evolution E2E, Rust format, Clippy, path-rule tests and Rust advisories without adding OS packages. The private privacy scan runs locally. A second local Linux run was unavailable on the macOS development host because the installed Docker CLI could not connect to a running Linux engine. A running Linux engine or an isolated Linux host with the pinned tools is needed for that repeat. Full Linux desktop builds and self-tests run in the public CI matrix; the Linux checks that need a person are LARES-082.

## Cross-agent recall

Run the [memory evaluations](memory-evaluations.md) on isolated fictional copies. Track each provider direction separately. A passing contract check alone cannot establish that an agent recorded the right facts.
