# ADR 0013: Modules are first-class; v1 catalog is media-log then finance-ledger

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Domains differ widely (media, finance, home, career). Users extend and contribute per domain.

## Decision
- A **module** is the unit users extend and contribute. It brings its own `AGENTS.md`, schemas, skills, views, optional UI views and importers. The packaging format is proposed in [0015](0015-module-package-format.md).
- The v1 catalog is **media-log** (proves the module format with minimal logic) and then **finance-ledger** (proves cross-dataset foreign keys, deterministic importers, reconciliation, shared balances between people, and a module code view). `career` and `home` follow in v1.x.
- finance-ledger ships a **generic declarative CSV mapping engine** and one example mapping for an invented bank. Real bank mappings are written in users' vaults, never upstream. Account ownership and holders are data.

## Consequences
The module format must be stable enough by the end of M3 to support finance-ledger without redesign.

## Alternatives considered
Shipping per-bank parsers upstream: they would encode real institutions' formats and need constant maintenance.
