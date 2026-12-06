# ADR 0015: Module package format and installation

- **Status:** Proposed
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
[0013](0013-modules-first-class-and-v1-catalog.md) makes modules first-class but leaves the format open.

## Decision (proposed)
A module is a folder with `module.yaml` (name, version, compatible `lares` semver range, `provides`: types, registries, datasets, skills, views, ui views, importers, and its dependencies on other modules), `AGENTS.md`, `schemas/`, `skills/`, `views/`, optional `ui/`, `importers/`, `scaffold/` and `README.md`. Installing copies its framework files into `.lares/` under a module namespace and its scaffold into `areas/<name>/`, records it in `manifest.yaml`, and hashes its files in `upstream.lock`. Local modules use the same format under `.lares/modules/<name>/`. Schema and dataset names are namespaced `<module>.<name>` to avoid collisions.

## Consequences
To be confirmed while building media-log (LARES-030). Accept or revise before finance-ledger starts.

## Alternatives considered
Modules as npm-style packages (conflicts with [0002](0002-source-only-copy-and-own-distribution.md)); a single flat schemas folder (name collisions, unclear ownership).
