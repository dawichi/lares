---
name: reset-app
description: Restore all or selected app files from this vault's locked release.
---

Run `lares reset-app plan` to list files and CUSTOM.md feature headings. Ask which files or features to restore. Use `--full`, repeated `--path <path>`, or repeated `--feature <heading>` to preview the selection. Show the planned removals as well as the restorations.

For an ordinary plan, wait for user confirmation and repeat the selection with `apply --approve ordinary:<digest>`. For a security-relevant plan, ask the user to run the same selection with `apply --terminal` in their own terminal.
