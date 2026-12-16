# ADR 0023 — One memory across independent tools

Accepted for v0.3.0 on 2026-12-16. Extends ADRs 0009, 0017, 0019, 0020 and 0022. Supersedes the Restic-only restriction of ADR 0004 for owner-managed backups and explicitly reviewed local exports. Vault pushes remain forbidden.

## Context

A conversation can begin with a note, continue in a project folder or another application, then return to the note with a result. Copying external files into memory creates unrelated search matches, costly scans and misleading backup coverage. Concurrent topics must be able to finish independently.

## Decision

- Keep the vault as the starting point and durable record. Separate the authority to change an external system from the ability to recall its context. No workspace, tracker, module or external account is required.
- Reserve a single root `workspaces/` for excluded trees. Prefer existing directories in place. Store the owner's approved local folders in ignored machine state. A fixed internal root lets every reader and backup exclude it before parsing configuration. Arbitrary exclusions in a portable manifest could hide existing records or grant access on a different computer.
- Bound agent exceptions to explicit paths and a verified independent Git repository. The vault Git floor still applies, including rejection of tracked workspace files. Host permissions remain authoritative. Hooks prevent common accidents and cannot sandbox arbitrary shell programs.
- Isolate recorded writes by session and serialize commits. A change to a previously clean file is insufficient proof of authorship. Shell tools must name their changes. Hold simultaneous claims for review.
- Use typed note frontmatter as a view source. The note stays authoritative. Keep aggregate views local, read-only and subject to discovery exclusions.
- Accept backups managed independently as an owner statement. Report verification as unknown. Require encryption before off-machine storage. A reviewed local export creates a separate, unencrypted copy. Nothing transfers automatically and an owner must review content and authorize any onward disclosure separately.

## Consequences

Registration must be reviewed on a new machine. Excluded files need their own recovery plan. An application without hooks may require manual commits. A stale local lock can delay a commit. An export scan cannot judge whether a fact is appropriate for the intended reader. Restore tests and audience review remain human responsibilities.
