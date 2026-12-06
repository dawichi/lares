# ADR 0008: Contract shapes: typed notes, registries, datasets; schemas in the vault

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Agents write structured facts and the dashboard and CLI consume them. Without a contract, data drifts silently. Users must be able to add types without touching app code.

## Decision
Three shapes, all with schemas stored **in the vault** (`.lares/schemas/` and module schemas), not in app code:
- **Typed note:** YAML frontmatter with `type:`, validated by JSON Schema (draft 2020-12).
- **Registry:** a Markdown file with `type: registry` and one GFM table. Columns are matched **by header name**, so users may add columns. Rows are validated against a row schema.
- **Dataset:** CSV plus a **Frictionless Table Schema** (a documented subset), including primary keys and **foreign keys across datasets**.

Violations are reported as data issues and never hidden or dropped.

## Consequences
- A user's agent adds a type by adding a schema file.
- The supported Frictionless subset must be specified and implemented in core (see [Q-004](../questions.md)).

## Alternatives considered
- **TypeScript/Zod schemas in app code:** would require code changes per vault type.
- **A single format for everything (all YAML or all CSV):** worse readability for lists, or worse ergonomics for ledgers.
