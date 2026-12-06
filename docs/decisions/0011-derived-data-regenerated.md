# ADR 0011: Derived data is regenerated, never committed

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Aggregates (balances, monthly totals) can drift from their sources if they are stored and edited.

## Decision
Derived data is produced by `lares build` (and in memory by the dashboard) into `derived/`, which is git-ignored and excluded from backups. Derived data MUST NOT be committed or treated as a source of truth. When the derivation logic needs to change, the agent changes the scripts, not the outputs.

## Consequences
One source of truth per fact. Rebuild cost is paid on demand.

## Alternatives considered
Committing derived files for convenience: they drift and create merge noise.
