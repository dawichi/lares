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

Planned: `react`, `react-dom`, `react-router` (or a minimal router), `vega`, `vega-lite`, `vega-interpreter` (CSP-safe expressions), `tailwindcss`, `lucide-react`. Every addition beyond these needs a row.

| Package | Version | Purpose | Status |
|---|---|---|---|
| `react`, `react-dom` | 19.3.1 | The dashboard UI ([0006](../decisions/0006-react-vite-frontend.md)) | **Installed** (LARES-040) |
| `vega` | 6.4.0 | Renders declarative views (LARES-042): interpreter mode, SVG, a loader that refuses every request | **Installed** (LARES-042, approved 2026-12-07) |
| `vega-lite` | 6.5.0 | Compiles view charts to Vega, in a locked-down worker (it patches `Set.prototype` at import) | **Installed** (LARES-042, approved 2026-12-07) |
| `vega-interpreter` | 2.3.2 | CSP-safe expression evaluation for Vega (no `eval`) | **Installed** (LARES-042, approved 2026-12-07) |
| `@radix-ui/react-dialog` | 1.3.1 (2026-10-12) | Prompt dialogs and the narrow-window sidebar (LARES-062, approved 2026-12-08). Its scroll lock (`react-remove-scroll`) injects a `<style>` element the CSP refuses, so `vite.config.ts` aliases that package to a CSSOM stand-in (`ui/src/vendor/remove-scroll.tsx`); the original is installed as Radix's dependency but never bundled | **Installed** |
| `@radix-ui/react-dropdown-menu` | 2.2.1 (2026-10-12) | Row and page menus (LARES-062); same scroll-lock replacement | **Installed** |
| `@radix-ui/react-tooltip` | 1.4.1 (2026-10-12) | Tooltips (collapsed sidebar, budget details) (LARES-062) | **Installed** |
| `@radix-ui/react-collapsible` | 1.2.1 (2026-10-12) | Sidebar sections and budget details (LARES-062) | **Installed** |
| `@radix-ui/react-toast` | 1.3.1 (2026-10-12) | Confirmation toasts (LARES-062). shadcn's current toast, Sonner, injects its stylesheet and is not used | **Installed** |
| `@radix-ui/react-slot` | 1.5.0 (2026-10-12) | `asChild` composition in shadcn components (LARES-062) | **Installed** |
| `@fontsource/ibm-plex-sans` | 5.3.0 (2026-07-19) | IBM Plex Sans font files (LARES-063): only the latin and latin-ext `woff2` files of weights 300–600 are bundled, through `ui/src/fonts.css`; no CSS of the package is imported. SIL OFL 1.1, notice in `THIRD-PARTY-NOTICES.md` (5.3.1, 2026-12-06, was too new) | **Installed** |
| `@fontsource/ibm-plex-mono` | 5.3.0 (2026-07-19) | IBM Plex Mono, weights 400 and 500, the same way (LARES-063; 5.3.2, 2026-12-06, was too new) | **Installed** |
| `class-variance-authority` | 0.7.1 (2024-11-26) | Component variants (shadcn/ui's helper, LARES-062) | **Installed** |
| `clsx` | 2.1.1 (2024-04-23) | Class name joining (shadcn/ui's `cn`, LARES-062) | **Installed** |
| `tailwind-merge` | 3.7.1 (2026-11-19) | Resolves conflicting Tailwind classes in `cn` (LARES-062) | **Installed** |
| `lucide-react` | 1.78.0 | Icons (STYLE-005). Each icon is imported on its own (`lucide-react/icons/<name>`); a Biome rule rejects the barrel, dynamic and dist imports, so only used icons are bundled | **Installed** (LARES-041, approved 2026-12-07) |

The UI calls Tauri through `window.__TAURI__` (`withGlobalTauri`), so `@tauri-apps/api` is not used.

- **shadcn/ui (LARES-062):** not a package. Its component source is copied into `ui/src/components/ui/` and adapted, as shadcn intends (MIT, notice in `THIRD-PARTY-NOTICES.md` and `licenses/MIT-shadcn-ui.txt`). The Radix packages and the three helpers above are what it needs. Versions were the newest at least 14 days old on 2026-12-08 (dates in the table; the newest Radix releases, 2026-12-07, were too new). Adding them installed 47 packages: the Radix primitives they share (`@radix-ui/react-primitive`, `-popper`, `-portal`, `-presence`, `-focus-scope`, `-dismissable-layer` and smaller ones), `@floating-ui/core`, `-dom` and `-react-dom` (menu and tooltip positioning), `aria-hidden`, and `react-remove-scroll` with its helpers (installed, not bundled). Not used, because they inject `<style>` elements the CSP refuses: Radix Select, Radix ScrollArea, Sonner. The calendar view is Lares' own month grid, so `react-day-picker` and `date-fns` (shadcn's Calendar) are not needed.

- **Vega's bundle:** about 800 kB in total, split into the chart chunk and the worker chunk, both loaded on demand; adding them installed 79 packages (Vega's own modules and d3).
- **Not a dependency, but third-party code:** `ui/public/harden.js` adapts the override-taming technique and enablement list from SES 2.3.0 (`src/enable-property-overrides.js` and `src/enablements.js`), Apache-2.0, Copyright 2018 Endo Contributors (the first file is itself adapted from SES/Caja, Copyright (C) 2011 Google Inc.). SES itself is not installed. Apache-2.0 obligations, met in the template so that every vault carries them:
  - the file header keeps the copyright and license notice and says what Lares changed;
  - the full license text is in `template/.lares/app/licenses/Apache-2.0.txt`, and `template/.lares/app/THIRD-PARTY-NOTICES.md` lists the adapted file;
  - no NOTICE entry: neither the SES package nor the Endo repository has a NOTICE file (section 4(d));
  - `scripts/third-party-notices.test.ts` fails if the notice, the license text (by SHA-256) or the listing goes missing. Any further adapted code is added to that file and that test.

## Runtime: desktop (Rust)

Direct crates are pinned exactly in `Cargo.toml`. No Tauri plugins.

| Crate | Version | Purpose | Status |
|---|---|---|---|
| `tauri` | 2.12.7 (`custom-protocol` always on) | Desktop shell ([0005](../decisions/0005-tauri-desktop-with-hardened-web-fallback.md)) | **Installed** (LARES-040) |
| `tauri-build` | 2.7.6 (build) | Embeds the config, the UI and the capability ACL | **Installed** (LARES-040) |
| `serde` / `serde_json` | 1.0.228 / 1.0.157 | IPC types. `serde` 1.0.229 (with `serde_core` and `serde_derive`) was yanked upstream on 2026-12-09 and `cargo audit --deny warnings` refused it; pinned back to 1.0.228 (2025-09-27), the newest non-yanked release at least 14 days old (1.0.230 was a day old). Move forward once a release passes the 14-day rule | **Installed** (LARES-040) |
| `lares-vault-access` | path crate, std only | All path and allow-list rules | **Implemented** (LARES-040) |

The resolved tree has about 440 crates (`Cargo.lock`, committed; every build uses `--locked`).

## Dev only

Installed (LARES-001), exact versions in `package.json` and `bun.lock`:

| Package | Version | Purpose |
|---|---|---|
| `typescript` | 7.0.2 | Type-checking only (`noEmit`; Bun runs the sources) |
| `@biomejs/biome` | 2.6.8 | Formatter and linter (TS-008), including the core runtime-import ban |
| `@types/bun` | 1.4.4 | Bun types for the CLI, scripts and tests, matched to the pinned runtime. Never visible to core |
| `fast-check` | 4.11.0 | Property-based tests for parsers and path normalization (LARES-003) |

Installed in LARES-040, for the dashboard UI: `vite` 8.3.8, `@vitejs/plugin-react` 6.3.0, `@types/react` and `@types/react-dom` 19.3.0 (types only; approved 2026-12-07). Installed in LARES-041: `tailwindcss` and `@tailwindcss/vite` 4.3.5 (STYLE-001, approved 2026-12-07). Tailwind v4 compiles with a native "oxide" binary from a per-platform optional package. It has no install script; resolving and building on Windows is a LARES-081 check (CI's non-required `windows` job builds the UI on every push). **`@tauri-apps/cli` is not used** (decided 2026-12-07): the app is built with `vite build` and `cargo build --release --locked`, and `lares-dashboard --self-test` proves the result matches a `tauri build` (embedded UI, no devUrl, strict CSP, capability ACL). Planned: Playwright (e2e, M4). Dev dependencies are installed in the vault too, because users build locally, so the same scrutiny applies.

## Controls

- **Release age (supply chain):** every new or upgraded dependency (runtime **and** dev) MUST be a release at least **14 days old**, unless a security fix requires a newer version; record that exception here. Enforced for npm packages by `minimumReleaseAge = 1209600` in `bunfig.toml`. For **GitHub Actions** (pinned by commit SHA) and the **Bun runtime** version it is a **manual check**: confirm the release date before changing a pin.
- **Release age for crates (decided 2026-12-07):** Cargo has no such setting. `scripts/check-crate-age.ts` enforces it:
  - every crates.io package in `desktop/Cargo.lock` must appear in `scripts/data/crate-dates.json` (publish dates from crates.io) and have been published at least 14 days before the lock last changed;
  - `bun run check` runs it offline, and CI also re-fetches 20 random records from crates.io to catch a tampered record;
  - `--refresh` adds the dates of new crates, and `--fix` pins each too-new crate to the newest semver-compatible release that is old enough (`cargo update --precise`).
- The only release age exception in `scripts/data/crate-age-exceptions.json` is `field-offset` 0.3.8, used by GTK on Linux. Versions 0.3.2 through 0.3.7 were yanked. The maintainer approved 0.3.8 on 2026-12-27 after review of the [memory safety fix](https://github.com/Diggsey/rust-field-offset/pull/32). Its SHA-256 is `ad8997c5852f91b33ca373ba3682ce7bb3f17e42f92b801a138cd9ecec0b596c`. No advisory ignore was added. The age check uses the lockfile's last change date. Remove the exception when the lock drops this version or when the lock next changes on or after 2027-01-10 20:13:28 UTC.
- **Crate advisories:** CI runs `cargo audit` from the official `cargo-audit` 0.23.0 release binary, pinned by SHA-256. RustSec publishes no checksum file, so the hash was recorded from the downloaded release.
- **Advisory ignores (`scripts/data/audit-ignores.json`):** every advisory fails CI unless it has a dated ignore with a reason, a review date and who approved it; `scripts/audit-ignores.ts` fails once a review date passes or Tauri changes. Standing rule (maintainer, 2026-12-08):
  - an agent may add an ignore itself only when **all three** hold: (a) the crate already has a maintainer-approved ignore; (b) the fix exists but is under 14 days old; (c) the reason states why Lares isn't exposed. It reports each one to the maintainer afterwards;
  - it stops and asks the maintainer if the crate is new to the list, if there is real exposure (input from outside the bundled UI, web mode, or vault content parsed through the affected path), or if the advisory is high or critical severity;
  - a red CI on `main` is fixed by the next push; no new work is pushed on top of it.
- **Build-time code:** `CARGO_HOME` isolates downloads, not execution. `build.rs` scripts and proc macros of every crate in the lock run during a build. The controls are the lock (`--locked` everywhere), the age rule, `cargo audit`, and the small direct set above.

- `bun.lock` and `Cargo.lock` committed. CI and `/setup` install with `--frozen-lockfile` (DEP-001/002).
- Bun pinned via `manifest.yaml` and `package.json` `packageManager`. Rust pinned to **1.99.1** (released 2026-10-13) in two ways (DEP-003, decided 2026-12-07): `rust-toolchain.toml` for rustup and CI, and `rust-version = "1.99"` in `Cargo.toml` as a floor that every toolchain enforces, including distribution-packaged ones that ignore `rust-toolchain.toml`.
- **Linux CI and system packages (decided 2026-12-07):** the dashboard's path rules live in a crate without Tauri (`desktop/vault-access`), tested with `cargo test` in CI without system packages (no apt). The full Tauri build is verified locally on macOS until the OS matrix (LARES-090). The public-only `desktop` job (LARES-066) installs Tauri v2's documented Linux prerequisites (WebKitGTK 4.1 and friends) and `xvfb` from the runner's Ubuntu archive for the Linux build and self-tests; these packages are build and test tools on the runner, never shipped to a vault.
- **Dependency confusion (decided 2026-12-08):** `@lares/*` packages exist only in the workspace (`workspace:*`), but anyone can register the `@lares` scope on a public registry. A script run outside the workspace once made Bun look `@lares/core` up on npm (runtime auto-install; it found nothing). Closed by configuration:
  - both install roots (the repository and the vault's `.lares/app`) have a `bunfig.toml` with `[install] auto = "disable"` (no install at run time) and `[install.scopes] "@lares" = "http://127.0.0.1:1/"` (a closed loopback port, so a lookup fails instead of downloading). `bun install` from a workspace member folder uses the root's settings;
  - Bun reads `bunfig.toml` only from the working folder, so the `lares` shims pass `--config=<vault>/.lares/app/bunfig.toml`: the vault's settings apply from any folder, including before `/setup` has installed anything;
  - `scripts/check-lares-scope.ts` (in `bun run check`, so CI and the local suite) fails if a bunfig loses these settings, a package.json declares an `@lares/*` dependency other than `workspace:*`, a `bun.lock` has a non-workspace `@lares` entry, an installed `node_modules/@lares/*` isn't a link into the workspace, a shim drops `--config`, or a `bun install` in CI, `/setup` or the e2e test lacks `--frozen-lockfile`.
- Dependency lifecycle scripts do not run: `trustedDependencies` is an explicit empty list in `package.json` (DEP-004). `bunfig.toml` sets `exact = true`.
- `bun audit --audit-level=high` runs in CI and blocks on high or critical findings. The response policy (private vulnerability reporting, acknowledgement within 7 days, best effort) is in [`SECURITY.md`](../../SECURITY.md) (DEP-006, Q-010 resolved 2026-12-11).

## External tools in CI

- **Restic (LARES-032, decided 2026-12-07):** CI downloads a pinned release binary from Restic's official GitHub releases and verifies its SHA-256 in the workflow. No distribution packages (apt). The 14-day release-age rule applies to upgrades of the pin. Pinned: **v0.20.0** (published 2026-11-19), `restic_0.20.0_linux_amd64.bz2`, SHA-256 `0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7`, and for the public-only macOS job `restic_0.20.0_darwin_arm64.bz2`, SHA-256 `0962c515acd9fb6937a658e9d8505200f72a6a0c6a2d334c0290b8002377dfb7`, both from the release's `SHA256SUMS`. Restic is not bundled: users install it themselves, and `lares backup` requires 0.20.0 or later (the version CI tests).

## Licenses

Lares is MIT-licensed ([ADR 0012](../decisions/0012-mit-license.md)). Every package in `bun.lock`, the vault app's `template/.lares/app/bun.lock` and `desktop/Cargo.lock` must be under a license compatible with distributing Lares under MIT (publish gate, LARES-080; checked in LARES-066):

- `scripts/check-licenses.ts` (in `bun run check`, so CI and the local suite) fails when a locked package is missing from the committed record `scripts/data/licenses.json` or its SPDX expression can't be satisfied with the allowed list. `--refresh` adds new packages (npm registry; Cargo sources under `CARGO_HOME`, else crates.io). `tests/licenses.test.ts` tests the SPDX evaluation and compares the record with the installed `package.json` files.
- **Allowed (closed list):** 0BSD, Apache-2.0, BSD-2-Clause, BSD-3-Clause, BlueOak-1.0.0, CC0-1.0, ISC, MIT, MIT-0, MPL-2.0, OFL-1.1, Unicode-3.0, Unlicense, Zlib, and the `LLVM-exception`. A new license needs a review and an entry here.
- **MPL-2.0** is file-level copyleft. Lares ships source only and uses those files unmodified: `lightningcss` (Tailwind's CSS build, build time only) and the crates `cssparser`, `cssparser-macros`, `selectors`, `dtoa-short` and `option-ext`, compiled into the dashboard the user builds. Anyone who distributes a built binary must also point to those crates' source.
- **OFL-1.1** covers the IBM Plex fonts bundled into the dashboard, with their notice in `template/.lares/app/THIRD-PARTY-NOTICES.md`.
- **Adapted code** (copied into Lares' own files, not installed): SES's `harden.js` (Apache-2.0), the shadcn/ui components (MIT) and the IBM Plex fonts keep their notices and license texts, listed in `THIRD-PARTY-NOTICES.md` and checked by `scripts/third-party-notices.test.ts`.
- Result on 2026-12-11: 251 npm packages and 432 crates, all compatible. The few packages with several licenses to choose from (for example `MIT OR Apache-2.0 OR LGPL-2.1-or-later`) are used under a permissive one.

## Landing page (LARES-070)

| Package | Purpose | Justification | Status |
| --- | --- | --- | --- |
| Astro 7.4.13 | Static site generator, build only | [ADR 0014](../decisions/0014-landing-static-on-vercel.md) specifies Astro for isolated static output with local assets. The site ships no client JavaScript. | Pinned in the independent [landing project](../../landing/README.md), outside the vault workspaces. |

The separate lockfile uses the same 14-day minimum and high/critical audit threshold as the root. On 2026-12-13 the unfiltered audit reported three moderate advisories for `css-what` 7.0.0 through SVGO. The site uses fixed local assets and takes no user-supplied SVG input. Recheck when SVGO accepts a patched version. No audit exclusions were added.
