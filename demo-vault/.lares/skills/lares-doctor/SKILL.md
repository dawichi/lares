---
name: lares-doctor
description: Check this Lares vault and fix what is wrong. Use after changing notes, registries or datasets, when a commit is blocked, or when the user asks whether the vault is healthy.
---

# Check the vault

1. Run `.lares/bin/lares doctor` from the vault root (`--json` for machine-readable output).
2. **Data issues** (codes like `registry.row-invalid`, `dataset.type-mismatch`): each names a file and a line. Fix the data in that file, never the schema, unless the user asks for a structural change; then record it in `.lares/CHANGES.md`.
3. **Safety errors** (`safety.*`): do not try to work around them. Explain them to the user:
   - a remote, a synced folder, or missing hooks is a setup problem;
   - `safety.framework-modified` means framework code changed: ask whether it was intended, and if so record it in `.lares/app/CUSTOM.md`;
   - `safety.source-modified` means a committed source changed: restore it from Git history.
4. Warnings (full-disk encryption unknown or off, declared customizations) are reported to the user once, not fixed silently.
5. Run `doctor` again until it reports no errors.
