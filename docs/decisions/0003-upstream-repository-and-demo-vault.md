# ADR 0003: Single public upstream repository and a fictional demo vault

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** [0020](0020-work-and-freelance-vaults-backup-choice-and-links.md), for the scope line only (Lares now serves personal, freelance and work vaults, each with one owner)

## Context
The framework, template, modules, app, migrations, landing page and documentation must evolve together and be testable. Developing against real personal data risks leaking it into an open-source history that is never rewritten.

## Decision
- This repository is the single upstream. It is open source from its first commit, even while private. Every vault (including the maintainers') installs from tagged releases with `/setup` and updates with `/upgrade`. There is no "extract later" step.
- The only development and test data is `demo-vault/`, built around an invented persona and invented institutions. Real vault data MUST NOT be read, imported, modeled on or committed.
- Repository content MUST be impersonal technical material, justified on technical grounds.
- Lares' scope is strictly personal data. Work and team systems are out of scope, except importing a user's own career facts under a written importer rule.

## Consequences
- The demo vault does four jobs: development data, e2e fixtures, landing screenshots and guide examples. It must be rich enough for all four.
- Real-world validation happens outside this repository (beta users migrating their own vaults).

## Alternatives considered
- **Build inside a real vault, then extract:** faster feedback on real data, but high leak risk and a costly extraction step.
