# Dependency Budget

Every runtime dependency is copied into every user's vault and run on their machine ([0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)). Each direct dependency needs a row here before it is added (DEP-005). **Status:** the runtime rows are proposed and nothing is installed yet. The dev tools are installed (see below).

## Runtime: core

| Package | Purpose | Why not hand-written | Status |
|---|---|---|---|
| `yaml` 2.9.1 | Frontmatter, manifest, views, mappings (parsed with the YAML 1.2 core schema, so dates stay strings) | YAML 1.2 is too intricate to hand-roll safely | **Installed** (LARES-003) |
| JSON Schema validator **without code generation** (candidates: `@cfworker/json-schema`, `@hyperjump/json-schema`) | Typed notes, registry rows, framework files | Must run under a strict CSP with no `eval` ([0016](../decisions/0016-eval-free-validation.md)) | Proposed, pick in LARES-004 |
| Registry table parser | Parse registry tables | **Hand-written** in `core/src/registry-table.ts`: registries need only GFM table rules (optional outer pipes, `\|` escapes, padding and truncating cells, skipping fenced code), covered by unit and property tests. The three mdast packages are not needed | Decided (LARES-003) |
| CSV parser | Datasets | **Hand-written** strict RFC 4180 parser in `core/src/csv.ts`, with a property-based round-trip test | Decided (LARES-003) |
| Frictionless validation | Datasets | **Implemented in core** for the supported subset; no maintained eval-free TS implementation is known ([Q-004](../questions.md)) | Proposed |
| Decimal arithmetic | Money | Proposed: an integer minor-units representation, no dependency | Proposed |

## Runtime: UI

`react`, `react-dom`, `react-router` (or a minimal router), `vega`, `vega-lite`, `vega-interpreter` (CSP-safe expressions), `tailwindcss`, `lucide-react`. Every addition beyond these needs a row.

## Runtime: desktop (Rust)

`tauri` v2 and `serde`/`serde_json` only. No Tauri plugins planned.

## Dev only

Installed (LARES-001), exact versions in `package.json` and `bun.lock`:

| Package | Version | Purpose |
|---|---|---|
| `typescript` | 7.0.2 | Type-checking only (`noEmit`; Bun runs the sources) |
| `@biomejs/biome` | 2.6.10 | Formatter and linter (TS-008), including the core runtime-import ban |
| `@types/bun` | 1.4.4 | Bun types for the CLI, scripts and tests, matched to the pinned runtime. Never visible to core |
| `fast-check` | 4.11.0 | Property-based tests for parsers and path normalization (LARES-003) |

Planned: `vite`, `@vitejs/plugin-react`, `@tauri-apps/cli`, Playwright (e2e, M4). Dev dependencies are installed in the vault too, because users build locally, so the same scrutiny applies.

## Controls

- `bun.lock` and `Cargo.lock` committed. CI and `/setup` install with `--frozen-lockfile` (DEP-001/002).
- Bun pinned via `manifest.yaml` and `package.json` `packageManager`. Rust pinned via `rust-toolchain.toml` (DEP-003).
- Dependency lifecycle scripts do not run: `trustedDependencies` is an explicit empty list in `package.json` (DEP-004). `bunfig.toml` sets `exact = true`.
- `bun audit --audit-level=high` runs in CI and blocks on high or critical findings. The full response policy is in [Q-010](../questions.md) (DEP-006).
