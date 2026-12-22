# Lares Documentation

The design and AI-agent handoff package for the Lares upstream repository. **Status:** M1–M6 are implemented, and the publish gate is prepared (LARES-066; releases unsigned since LARES-067, [ADR 0021](decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)). The [landing page](../landing/README.md) builds locally. Deployment is pending. Each document states its own status.

See [owner personalization](operations/personalization.md) for setup choices, agent workflows and dashboard redesigns.
For current status and dated changes, see [Area history](operations/status-history.md).

For everyday navigation, see [dashboard search](operations/dashboard-search.md), [local sidebar settings](operations/sidebar-settings.md) and the [sidebar format](../spec/sidebar.md).

## Start here

- [`AGENTS.md`](AGENTS.md): agent instructions and source-of-truth boundaries.
- [`project-standards.yml`](project-standards.yml): selected standards, profiles, compliance, exceptions and deferred work.
- [`delivery-plan.md`](delivery-plan.md): milestones and the publish gate.
- [`work/TODO.md`](work/TODO.md): the work queue, including the first implementation slice.
- [`questions.md`](questions.md): open questions with owners and next actions.

## Existing systems

- [Workspace permissions and session behavior](operations/workspaces.md)
- [Adopting a collection](../template/.lares/skills/adopt/SKILL.md)
- [Scanning and reviewed exports](operations/portability.md)

## Documentation map

How to read the labels: **Decided** means it is in an accepted ADR. **Proposed** means it is a design recommendation awaiting confirmation or implementation. **Open** means it is in `questions.md`.

- Product: [`product/vision.md`](product/vision.md), [`product/terminology.md`](product/terminology.md) (official terms), [`product/rehearsal-gaps.md`](product/rehearsal-gaps.md)
- Architecture:
  - [`architecture/overview.md`](architecture/overview.md): components, layers, dependency direction, technology choices
  - [`architecture/vault-and-contract.md`](architecture/vault-and-contract.md): brain layout, contract shapes, modules, manifest, lockfile
  - [`architecture/core-cli-hooks.md`](architecture/core-cli-hooks.md): core API, CLI, hook commands, agent adapter capability table
  - [`architecture/dashboard.md`](architecture/dashboard.md): Tauri app, Rust boundary, views, web mode
  - [`architecture/distribution.md`](architecture/distribution.md): `/setup`, `/upgrade`, `/reset-app`, `/propose`, releases
  - [`architecture/dependencies.md`](architecture/dependencies.md): dependency budget and justifications
- Specification: [`../spec/contract.md`](../spec/contract.md) (brain contract), [`../spec/modules.md`](../spec/modules.md) (module format)
- Security: [`security/threat-model.md`](security/threat-model.md), [`security/platform-checks.md`](security/platform-checks.md) (doctor safety rules), [`security/secret-scan.md`](security/secret-scan.md) (secret-scan rules)
- Operations: [`operations/backup.md`](operations/backup.md), [`operations/stranger-rehearsal.md`](operations/stranger-rehearsal.md) (the `/setup` rehearsal for the publish gate), [`operations/sidebar-settings.md`](operations/sidebar-settings.md) (local sidebar and start page choices, per brain)
- Quality: [`quality/testing.md`](quality/testing.md)
- Decisions: [`decisions/README.md`](decisions/README.md)
- Work queue: [`work/README.md`](work/README.md), [`work/TODO.md`](work/TODO.md)

## Maintenance

Project facts live here or in the source files they describe. Update this index when adding or moving maintained documents, and link instead of duplicating. Once user-facing specification moves into `spec/` (milestone M3), the architecture documents link to it rather than restating it.
