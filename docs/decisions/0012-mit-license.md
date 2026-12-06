# ADR 0012: MIT license, shipped inside every vault

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Copy-and-own distribution means every vault contains a copy of the code.

## Decision
The repository is licensed **MIT**, "Copyright (c) 2026 The Lares Authors". The template ships `LICENSE` inside `.lares/app/`, and `/upgrade` and `/reset-app` keep it there. Modules and demo-vault content use the same license unless a file states otherwise.

## Consequences
Maximum freedom to adapt. The notice travels with every copy automatically.

## Alternatives considered
- **Apache-2.0:** NOTICE handling adds friction for copy-the-source.
- **AGPL-3.0:** discourages adaptation and doesn't fit a local-only tool.
