# Modules

**Status:** Implemented in core (`module-install.ts`, `modules.ts`) with two modules, [`media-log`](../modules/media-log/) and [`finance-ledger`](../modules/finance-ledger/). The format is decided in [ADR 0015](../docs/decisions/0015-module-package-format.md) (Accepted).

A module is a domain package: datasets, typed notes or registries for one area of life, plus the agent instructions for that area. Installing it copies its files into a vault. After that, the vault owns its area content, and upstream owns the module's framework files.

## Package layout

```
modules/<name>/
├── module.yaml                         required
├── README.md                           what the module tracks
├── AGENTS.md                           agent instructions for the area (installed as an upstream file)
├── schemas/
│   ├── datasets/<n>.resource.json      Tabular Data Resources (spec/contract.md)
│   ├── types/<n>.schema.json           typed-note schemas
│   └── registries/<n>.schema.json      registry row schemas
├── skills/<s>/SKILL.md …              agent skills, installed as .lares/skills/<name>-<s>/ (LARES-031)
├── importers/<n>.mapping.yaml          declarative import mappings (LARES-050), installed into .lares/modules/<name>/importers/
└── scaffold/**                         starting files for areas/<name>/
```

**Importers** are declarative mappings only, never code ([ADR 0015 amendment](../docs/decisions/0015-module-package-format.md#amendment-2026-12-08-maintainer-lares-050)). Each is validated at install: its `name` must match the file name and its `target` must be one of the module's own datasets. The format and `lares import` are in [`finance-ledger.md`](finance-ledger.md) (Imports).

Part of the target format, but **deferred**. A package that contains any of these is rejected until its milestone defines it:

| Folder | Purpose | Defined in |
|---|---|---|
| `views/` | Declarative dashboard views | Not yet: views live in the vault's `.lares/views/` (LARES-042) |
| `ui/` | Module UI components | Deferred ([ADR 0018](../docs/decisions/0018-release-authenticity-and-review.md)). v1 built-in module pages are framework code |

## `module.yaml`

```yaml
name: media-log                   # lowercase words joined by hyphens; also the area folder name
version: 0.1.0                    # the module's own semver (separate from the Lares release version)
lares: ">=0.0.0 <0.2.0-0"          # compatible Lares versions: space-separated comparators, all must hold
description: Games owned or played, with the platforms they run on.
provides:                         # short names, without the module prefix
  datasets: [games, platforms]
  types: []
  registries: []
depends: []                       # modules this one may reference (cross-module foreign keys)
```

The format is validated by `.lares/schemas/framework/module.schema.json`. Unknown keys are rejected.

`lares` versions compare by SemVer precedence: a prerelease sorts before its release, and `0.1.0-beta.2` before `0.1.0-beta.10`. To cover a whole minor series and its betas, write the upper bound as the lowest prerelease of the next one: `">=0.0.0 <0.2.0-0"` accepts `0.1.0-beta.1`, `0.1.0` and `0.1.7`, and refuses `0.2.0-beta.1` and `0.2.0`. `/setup` checks every chosen module against the release before it writes anything.

## Installing

| Package file | Vault file | Kind |
|---|---|---|
| `module.yaml`, `README.md` | `.lares/modules/<name>/…` | framework |
| `schemas/datasets/<n>.resource.json` | `.lares/schemas/datasets/<name>.<n>.resource.json` | framework |
| `schemas/types/<n>.schema.json` | `.lares/schemas/types/<name>.<n>.schema.json` | framework |
| `schemas/registries/<n>.schema.json` | `.lares/schemas/registries/<name>.<n>.schema.json` | framework |
| `AGENTS.md` | `areas/<name>/AGENTS.md` | framework |
| `scaffold/<path>` | `areas/<name>/<path>` | scaffold |

- **Framework files** come from upstream, including the area's `AGENTS.md`. They are tracked in `upstream.lock` (LARES-033) and updated by the upgrade's 3-way merge, so local edits survive and conflicts are shown (LARES-060).
- **Scaffold files** (data files, `status.md`) are created only when missing. After that they are the user's, and an install or upgrade never overwrites them. `/setup` fills the install date into scaffold dates.
- A dataset descriptor's `name` must be `<name>.<n>`, and its `path` must be inside `areas/<name>/`.
- `provides` must list exactly the schemas the package ships.
- The install adds `{ name, version, source }` to `manifest.yaml` `modules`. `source` is `upstream`, or `local` for a module created in the vault, which keeps its package under `.lares/modules/<name>/` using the same layout.

## What `lares doctor` checks

These checks apply only in a vault with a `manifest.yaml`.

| Code | When |
|---|---|
| `framework.module-invalid` | A `module.yaml` is invalid, or its `name` differs from its folder |
| `framework.module-mismatch` | `manifest.yaml` and `.lares/modules/` disagree: a module is listed but not installed, installed but not listed, or listed at another version |
| `framework.module-incompatible` | The vault's Lares version is outside the module's `lares` range |
| `framework.module-provides-missing` | `provides` names a schema that is not installed |
| `schema.unknown-module` | A namespaced schema (`<module>.<name>`) belongs to no installed module |
| `schema.undeclared-dependency` | A foreign key reaches into another module that is not in `depends` |
