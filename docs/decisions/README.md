# Architecture Decision Records

Project-local ADRs for Lares. The ADR policy follows engineering-standards v0.6.0: accepted ADRs are immutable, and a changed decision gets a new ADR that supersedes the old one. Statuses: **Proposed** (a recommendation awaiting confirmation), **Accepted**, **Superseded**, **Rejected**. Open questions without a decision live in [`../questions.md`](../questions.md), not here.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-plain-text-vault-no-database.md) | Plain-text vault, no database | Accepted |
| [0002](0002-source-only-copy-and-own-distribution.md) | Source-only, copy-and-own distribution | Accepted |
| [0003](0003-upstream-repository-and-demo-vault.md) | Single public upstream repository and a fictional demo vault | Accepted; scope line superseded by 0020 |
| [0004](0004-data-never-leaves-unencrypted.md) | Data never leaves the machine unencrypted | Accepted |
| [0005](0005-tauri-desktop-with-hardened-web-fallback.md) | Tauri desktop dashboard with an opt-in hardened web mode | Accepted |
| [0006](0006-react-vite-frontend.md) | React + Vite frontend (exception: no profile yet) | Accepted |
| [0007](0007-bun-runtime-and-runtime-agnostic-core.md) | Bun runtime from source, runtime-agnostic core | Accepted |
| [0008](0008-vault-contract-shapes.md) | Contract shapes: typed notes, registries, datasets | Accepted |
| [0009](0009-agent-agnostic-hooks-and-git-floor.md) | Agent-agnostic hook commands, Git hooks as the security floor | Accepted |
| [0010](0010-upgrade-lockfile-and-three-way-merge.md) | Upgrades via a hash lockfile and three-way merge | Accepted |
| [0011](0011-derived-data-regenerated.md) | Derived data is regenerated, never committed | Accepted |
| [0012](0012-mit-license.md) | MIT license, shipped inside every vault | Accepted |
| [0013](0013-modules-first-class-and-v1-catalog.md) | Modules are first-class; v1 catalog | Accepted |
| [0014](0014-landing-static-on-vercel.md) | Landing page: static Astro on Vercel, no tracking | Accepted |
| [0015](0015-module-package-format.md) | Module package format and installation | Accepted |
| [0016](0016-eval-free-validation.md) | Eval-free schema validation under a strict CSP | Accepted |
| [0017](0017-turn-end-auto-commit.md) | Auto-commit once per agent turn | Accepted |
| [0018](0018-release-authenticity-and-review.md) | Release authenticity and review | Accepted; release signing superseded by 0021 |
| [0019](0019-declarative-view-kinds-and-area-tabs.md) | Declarative view kinds (chart, table, stat, board) and area page tabs | Accepted |
| [0020](0020-work-and-freelance-vaults-backup-choice-and-links.md) | Personal, freelance and work vaults; a backup choice; links in notes | Accepted |
| [0021](0021-unsigned-releases-tag-pinning-and-agent-review.md) | Unsigned releases for the beta: tag and commit pinning, and the agent's review | Accepted |
| [0022](0022-durable-recall.md) | Durable recall and audience boundaries | Accepted |
| [0023](0023-workspaces-and-portability.md) | One memory across independent tools | Accepted |
| [0024](0024-open-linked-local-documents.md) | Open linked local documents from the desktop dashboard | Accepted |
| [0025](0025-filing-into-protected-sources.md) | Filing a new document into protected sources | Accepted |
| [0026](0026-optional-dashboard.md) | Optional dashboard installation | Accepted |
