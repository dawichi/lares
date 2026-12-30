---
name: reset-app
description: Restore all or selected app files from this vault's locked release.
---

Run `lares reset-app plan` to list files and CUSTOM.md feature headings. Ask which files or features to restore. Use `--full`, repeated `--path <path>`, or repeated `--feature <heading>` to preview the selection. Show the planned removals as well as the restorations.

For an ordinary plan, wait for user confirmation and repeat the selection with `apply --approve ordinary:<digest>`. For a security-relevant plan, ask the user to run the same selection with `apply --terminal` in their own terminal.

After applying, verify as in "Verification" of `.lares/skills/upgrade/SKILL.md`: `lares doctor` and the CLI and core tests in every mode, then only what `dashboard.ui` calls for. With `none`, nothing of the dashboard is tested or built. Reset restores files from the locked release; it does not install UI packages for a mode that doesn't use them, and it does not change `dashboard.ui`.
