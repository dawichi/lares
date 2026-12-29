# ADR 0026 — Optional dashboard installation

**Accepted** on 2026-12-29 for v0.7.0. Implementation and release verification are pending. Extends [ADR 0002](0002-source-only-copy-and-own-distribution.md).

## Context

An agent can maintain a vault without opening a dashboard. Installing frontend packages and rebuilding the UI on every upgrade still couples that workflow to the frontend toolchain. Omitting UI source files would change the upstream inventory used to verify the base of a three-way merge. That would make missing files and local customizations harder to distinguish.

## Decision

Ship one source tree and keep a single release inventory. Record an optional `dashboard.ui` in the vault manifest. The owner chooses how to use the vault before choosing tools. Include the choice and its effects in the setup plan covered by approval.

| Value | Installation and maintenance policy |
|---|---|
| Omitted | Preserve the existing behavior, including detection of an existing native build. No automatic migration. |
| `none` | Install the CLI and core dependencies only. Skip frontend and native builds during setup, upgrade and rollback. |
| `web` | Include the browser UI. Routine maintenance needs no native build. |
| `desktop` | Include the UI and support native builds. Explain tool requirements and obtain approval before installation. |

Reject unknown explicit modes. Preserve `dashboard.allow` and `dashboard.app_name` independently. The mode grants no filesystem access and cannot authorize removal of existing builds, customizations or shortcuts. Keep the same approval, backup and recovery guarantees in every mode.

## Consequences

An agents-only vault still contains UI source and lock metadata. These files remain available for inspection, customization and later activation. No alternate release channel or prebuilt binary is introduced.

Verify the dependency boundary with an empty package cache. Test both successful and interrupted maintenance, a v0.6.1 vault with no mode, and a customized vault whose data and UI source survive mode changes. A test that merely checks whether a window opened cannot establish independence from the UI build.
