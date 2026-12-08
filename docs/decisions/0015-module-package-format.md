# ADR 0015: Module package format and installation

- **Status:** Accepted (2026-12-07, after review of the built media-log module, Q-011)
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
[0013](0013-modules-first-class-and-v1-catalog.md) makes modules first-class but leaves the format open. The format was proposed, then checked by building the first module (`modules/media-log/`, LARES-030) before it was accepted.

## Decision

**Package.** A module is a folder `modules/<name>/` with:
- `module.yaml`;
- `README.md` and `AGENTS.md`;
- `schemas/` (`datasets/`, `types/`, `registries/`);
- `scaffold/`.

`spec/modules.md` is the normative description.

**`module.yaml`** is strict: unknown keys are rejected. It requires:
- `name`;
- `version`, the module's own semver;
- `lares`, the compatible Lares range as space-separated comparators;
- `description`;
- `provides`, the short names of the types, registries and datasets the package ships. `provides` must list exactly the schemas in the package.

`depends` lists the modules this one may reference, and it gates cross-module foreign keys (Q-004).

**Installation.**
- **Manifest location:** every installed module, upstream or local, keeps its `module.yaml` and `README.md` in `.lares/modules/<name>/`. Local modules (`source: local`) also keep the rest of their package there, in the same layout.
- **Schema namespace:** schemas are installed into the shared `.lares/schemas/<kind>/` folders, with the module name as a filename prefix: `<name>.<n>.resource.json`, `<name>.<n>.schema.json`. That prefix is the module namespace. Dataset descriptors must be named `<name>.<n>`, and their data paths must be inside `areas/<name>/`.
- **Upstream files:** `module.yaml`, `README.md`, the schemas, and the area's `AGENTS.md` (installed at `areas/<name>/AGENTS.md`). They are tracked in `upstream.lock` and updated through the upgrade's 3-way merge ([0010](0010-upgrade-lockfile-and-three-way-merge.md)), so user edits survive and conflicts are surfaced. Agent instructions that no longer match an upgraded schema are worse than a merge prompt, so `AGENTS.md` is not user-owned.
- **User files:** everything under `scaffold/` (data files such as CSV headers, `status.md`) goes into `areas/<name>/`. These files are created only when missing and are never overwritten. `/setup` fills the install date into scaffold dates.
- **Manifest entry:** installation records `{ name, version, source }` in `manifest.yaml`.

**Checks.** In a vault with a manifest, `lares doctor` checks that:
- `manifest.yaml` and `.lares/modules/` agree on names and versions;
- the vault's Lares version satisfies each module's `lares` range;
- everything in `provides` is installed;
- every namespaced schema belongs to an installed module.

Vaults without a manifest (bare contract checks) skip these checks.

**Deferred parts of the format.** These remain part of the target format but are **not supported yet**. A package that contains any of them is rejected until its milestone defines it:
- `skills/` (agent skills): defined in **M3** with `/setup` and skill links (LARES-031, Q-002);
- `views/` (declarative views): defined in **M4** (LARES-042);
- `ui/` (module UI components through the UI extension API): defined in **M4** (LARES-041) and first used by finance-ledger's budget view in **M5** (LARES-050);
- `importers/` (deterministic import code and mappings): defined in **M5** with finance-ledger (LARES-050).

## Consequences
- One schema loader serves template and module schemas, and dataset names are globally unique by construction.
- Module agent instructions follow schema changes on upgrade. Users who edit them get a merge prompt instead of silent drift.
- Area data is never touched by installs or upgrades.
- Each deferred part needs its own format section and checks before a module may ship it.

## Alternatives considered
- **Modules as npm-style packages:** conflicts with [0002](0002-source-only-copy-and-own-distribution.md).
- **A single flat schemas folder without prefixes:** name collisions and unclear ownership.
- **Per-module schema folders:** a second loader, and foreign-key names that no longer match file names.
- **`AGENTS.md` as a user-owned scaffold file:** upstream fixes would never reach existing vaults, and instructions would drift from upgraded schemas.

## Amendment (2026-12-08, maintainer, LARES-050)

- **`importers/`** is defined as **declarative mappings only** (`*.mapping.yaml`), interpreted by a generic engine in core. No module code runs at import. Format and rules: [`spec/finance-ledger.md`](../../spec/finance-ledger.md) (Imports).
- **Built-in module pages and logic, a v1 exception.** finance-ledger's budget page and its ledger checks and derivations are framework code in the app (`desktop/ui`, core), active only when the module is installed. The page reads only through the dashboard's read API and allow-list. The `ui/` package part stays deferred; it is revisited with [Q-019](../questions.md) (code customization), so finance-ledger is no longer its first user.
