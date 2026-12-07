# Modules

**Status:** Implemented in core (`module-install.ts`, `modules.ts`) with one module, [`media-log`](../modules/media-log/). The format follows [ADR 0015](../docs/decisions/0015-module-package-format.md), which is **Proposed** and under maintainer review ([Q-011](../docs/questions.md)). It may still change before finance-ledger.

A module is a domain package: datasets, typed notes or registries for one area of life, plus the agent instructions for that area. Installing it copies its files into a vault. After that, the vault owns its area content, and upstream owns the module's framework files.

## Package layout

```
modules/<name>/
├── module.yaml                         required
├── README.md                           what the module tracks
├── AGENTS.md                           agent instructions for the area
├── schemas/
│   ├── datasets/<n>.resource.json      Tabular Data Resources (spec/contract.md)
│   ├── types/<n>.schema.json           typed-note schemas
│   └── registries/<n>.schema.json      registry row schemas
└── scaffold/**                         starting files for areas/<name>/
```

Skills, views, UI components and importers are part of ADR 0015 but **not supported yet**. A package containing them is rejected until their milestones define them.

## `module.yaml`

```yaml
name: media-log                   # lowercase words joined by hyphens; also the area folder name
version: 0.1.0                    # the module's own semver (separate from the Lares release version)
lares: ">=0.0.0 <0.1.0"          # compatible Lares versions: space-separated comparators, all must hold
description: Games owned or played, with the platforms they run on.
provides:                         # short names, without the module prefix
  datasets: [games, platforms]
  types: []
  registries: []
depends: []                       # modules this one may reference (cross-module foreign keys)
```

The format is validated by `.lares/schemas/framework/module.schema.json`. Unknown keys are rejected.

## Installing

| Package file | Vault file | Kind |
|---|---|---|
| `module.yaml`, `README.md` | `.lares/modules/<name>/…` | framework |
| `schemas/datasets/<n>.resource.json` | `.lares/schemas/datasets/<name>.<n>.resource.json` | framework |
| `schemas/types/<n>.schema.json` | `.lares/schemas/types/<name>.<n>.schema.json` | framework |
| `schemas/registries/<n>.schema.json` | `.lares/schemas/registries/<name>.<n>.schema.json` | framework |
| `AGENTS.md`, `scaffold/<path>` | `areas/<name>/AGENTS.md`, `areas/<name>/<path>` | scaffold |

- **Framework files** come from upstream. They are replaced on upgrade and tracked in `upstream.lock` (LARES-033). Local changes to them go through `.lares/CHANGES.md` and the upgrade merge.
- **Scaffold files** are created only when missing. After that they are the user's, and an install or upgrade never overwrites them.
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
