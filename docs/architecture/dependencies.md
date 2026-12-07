# Dependency Budget

Every runtime dependency is copied into every user's vault and run on their machine ([0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)). Each direct dependency needs a row here before it is added (DEP-005). **Status:** the runtime rows are proposed and nothing is installed yet. The dev tools are installed (see below).

## Runtime: core

| Package | Purpose | Why not hand-written | Status |
|---|---|---|---|
| `yaml` 2.9.1 | Frontmatter, manifest, views, mappings (parsed with the YAML 1.2 core schema, so dates stay strings) | YAML 1.2 is too intricate to hand-roll safely | **Installed** (LARES-003) |
| `@cfworker/json-schema` 4.1.6 | Typed notes, registry rows, dataset descriptors | Must run under a strict CSP with no `eval` ([0016](../decisions/0016-eval-free-validation.md)). Chosen in Q-012: 672/672 on the official 2020-12 test cases for the keywords Lares uses, asserts calendar dates, sync API, zero dependencies, 6.4 KB min+gz, about 100 ms for 50k rows. Wrapped by `core/src/json-schema.ts`, the only module allowed to import it (Biome rule), so it can be swapped without touching callers | **Installed** (LARES-004) |
| Registry table parser | Parse registry tables | **Hand-written** in `core/src/registry-table.ts`: registries need only GFM table rules (optional outer pipes, `\|` escapes, padding and truncating cells, skipping fenced code), covered by unit and property tests. The three mdast packages are not needed | Decided (LARES-003) |
| CSV parser | Datasets | **Hand-written** strict RFC 4180 parser in `core/src/csv.ts`, with a property-based round-trip test | Decided (LARES-003) |
| Frictionless validation | Datasets | **Implemented in core** for the subset in [`spec/contract.md`](../../spec/contract.md) (`table-schema.ts`, `validate.ts`) | Decided (LARES-004) |
| Decimal arithmetic | Money | **Implemented in core** (`decimal.ts`): exact decimal strings compared digit by digit, no dependency | Decided (LARES-004) |

## Runtime: UI

`react`, `react-dom`, `react-router` (or a minimal router), `vega`, `vega-lite`, `vega-interpreter` (CSP-safe expressions), `tailwindcss`, `lucide-react`. Every addition beyond these needs a row.

## Runtime: desktop (Rust)

`tauri` v2 and `serde`/`serde_json` only. No Tauri plugins planned.

## Dev only

Installed (LARES-001), exact versions in `package.json` and `bun.lock`:

| Package | Version | Purpose |
|---|---|---|
| `typescript` | 7.0.2 | Type-checking only (`noEmit`; Bun runs the sources) |
| `@biomejs/biome` | 2.6.8 | Formatter and linter (TS-008), including the core runtime-import ban |
| `@types/bun` | 1.4.4 | Bun types for the CLI, scripts and tests, matched to the pinned runtime. Never visible to core |
| `fast-check` | 4.11.0 | Property-based tests for parsers and path normalization (LARES-003) |

Planned: `vite`, `@vitejs/plugin-react`, `@tauri-apps/cli`, Playwright (e2e, M4). Dev dependencies are installed in the vault too, because users build locally, so the same scrutiny applies.

## Controls

- **Release age (supply chain):** every new or upgraded dependency (runtime **and** dev) MUST be a release at least **14 days old**, unless a security fix requires a newer version; record that exception here. Enforced for npm packages by `minimumReleaseAge = 1209600` in `bunfig.toml`. For **GitHub Actions** (pinned by commit SHA) and the **Bun runtime** version it is a **manual check**: confirm the release date before changing a pin.

- `bun.lock` and `Cargo.lock` committed. CI and `/setup` install with `--frozen-lockfile` (DEP-001/002).
- Bun pinned via `manifest.yaml` and `package.json` `packageManager`. Rust pinned to **1.99.1** (released 2026-10-13) in two ways (DEP-003, decided 2026-12-07): `rust-toolchain.toml` for rustup and CI, and `rust-version = "1.99"` in `Cargo.toml` as a floor that every toolchain enforces, including distribution-packaged ones that ignore `rust-toolchain.toml`.
- **Linux CI and system packages (decided 2026-12-07):** the dashboard's path rules live in a crate without Tauri (`desktop/vault-access`), tested with `cargo test` in CI without system packages (no apt). The full Tauri build is verified locally on macOS until the OS matrix (LARES-090).
- Dependency lifecycle scripts do not run: `trustedDependencies` is an explicit empty list in `package.json` (DEP-004). `bunfig.toml` sets `exact = true`.
- `bun audit --audit-level=high` runs in CI and blocks on high or critical findings. The full response policy is in [Q-010](../questions.md) (DEP-006).

## External tools in CI

- **Restic (LARES-032, decided 2026-12-07):** CI downloads a pinned release binary from Restic's official GitHub releases and verifies its SHA-256 in the workflow. No distribution packages (apt). The 14-day release-age rule applies to upgrades of the pin. Pinned: **v0.20.0** (published 2026-11-19), `restic_0.20.0_linux_amd64.bz2`, SHA-256 `0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7` from the release's `SHA256SUMS`. Restic is not bundled: users install it themselves, and `lares backup` requires 0.20.0 or later (the version CI tests).
