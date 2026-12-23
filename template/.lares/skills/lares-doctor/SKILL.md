---
name: lares-doctor
description: Check this Lares vault and fix what is wrong. Use after changing notes, registries or datasets, when a commit is blocked, or when the user asks whether the vault is healthy.
---

# Check the vault

1. Run `.lares/bin/lares doctor` from the vault root (`--json` for machine-readable output).
2. **Data issues** (codes like `registry.row-invalid`, `dataset.type-mismatch`): each names a file and a line. Fix the data in that file, never the schema, unless the user asks for a structural change; then record it in `.lares/CHANGES.md`.
3. **Safety errors** (`safety.*`): do not try to work around them. Explain them to the user:
   - a remote, a synced folder, or missing hooks is a setup problem;
   - `safety.framework-modified` means framework code changed: ask whether it was intended. If it was meant as a dashboard change, it should have gone through `lares ui draft`, `plan` and `apply`, which declare the file in `.lares/app/CUSTOM.md`; offer that route. Otherwise the user records it in `CUSTOM.md` themselves (agents can't write under `.lares/app/`; the pre-write hook refuses): give them the line to add, the path in backticks. If it wasn't intended, `lares reset-app` restores it. Never edit `.lares/app/` to silence it;
   - `safety.source-modified` means a committed source changed: restore it from Git history.
   - `dataset.missing-column` is a warning: an optional column isn't in the CSV header, so it reads as empty. Check the file's Git history. If the column was there, restore it with its values. If a release added it, nothing is broken: add it to the header, with an empty value in every row, when it is first needed.
4. Warnings (full-disk encryption unknown or off, declared customizations) are reported to the user once, not fixed silently. `status.accumulated-history` is one of them (v0.5.3): an area's `status.md` has many dated entries, or a long page with struck-through and superseded lines, so it reads like a log. It is a hint and doctor still exits 0. It names counts and a line, never the note's text, and moves nothing. On a read-only request only report it. Otherwise offer once to review that area with the owner, following `.lares/skills/lares-memory/status-history.md`. Never split the note on your own, and never silence the hint by deleting dates or entries. A declared customization is trusted UI code the owner approved. After an upgrade, check it against the plan's overlaps before rebuilding.
   A problem in Lares itself is solved locally first. Offering an upstream issue with `lares propose` is optional, comes afterwards and sends nothing without the owner's permission.
5. Run `doctor` again until it reports no errors.

## Optional maintenance

`registry.archive-ready` is a suggestion. On a read-only request only report it. Otherwise offer to preview `lares archive plan` once. It lists confirmed closures at least 90 days old by ID and destination. Leave decisions and unknown closure dates alone. Start from a clean, recoverable vault. Show the summary and wait for owner approval in chat. Then run `lares archive apply --approve ordinary:<digest>` with that exact full digest. If it changes, preview again. Verify the diff, doctor and a context lookup by ID. Commit all affected registry files together through the usual hooks. Never schedule this. After an interruption check both copies for duplicates and preserve every outcome before retrying.
