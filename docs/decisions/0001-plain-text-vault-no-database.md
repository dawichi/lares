# ADR 0001: Plain-text vault, no database

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
A personal records system must outlive any tool, be readable by any AI agent without special integration, be diffable and versionable, and stay readable by a person without the app.

## Decision
All user data MUST live as Markdown, CSV and YAML files in one root folder (the vault), versioned with a local Git repository. Lares MUST NOT introduce a database as a source of truth. Indexes and caches MAY exist only as regenerable derived data ([0011](0011-derived-data-regenerated.md)).

## Consequences
- Any agent can read and write the vault with ordinary file tools. Git provides history, review (the Changes view) and recovery.
- Queries need a full parse. Performance must be designed with this in mind (snapshot in memory, bounded file sizes).
- Integrity is enforced by validation (the contract) rather than by database constraints.

## Alternatives considered
- **SQLite as the source of truth:** stronger constraints and queries, but opaque to agents and humans and harder to diff and merge.
- **A note app's proprietary format:** lock-in, and weak structured data.
