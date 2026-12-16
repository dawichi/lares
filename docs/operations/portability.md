# Portability: Export and Pre-Import Scan

**Status:** Implemented for v0.3.0 in `cli/src/export.ts` and `cli/src/scan.ts` (under `template/.lares/app/`), with tests in `cli/test/export.test.ts` and `cli/test/scan.test.ts`. Both commands were approved by the owner as designed here. Nothing in this document sends data anywhere.

Two commands move data across the vault's edge. They share one rule: **the owner reviews, then approves; nothing is automatic and nothing is sent.**

| Command | Direction | Purpose |
|---|---|---|
| `lares export --path <path>... --to <new folder>` | out | Write a reviewed, privacy-aware subset of the vault to a new folder |
| `lares scan <file or folder>...` | in | Check local files for secrets before they are imported into the vault |

## `lares export`

A one-way copy of chosen files, for sharing a part of the vault (a project folder, a set of notes) without the rest, without its Git history and without anything marked private.

### Flow: preview, then a reviewed digest

1. **Preview.** `lares export --path areas/home --to ~/Desktop/home-share` writes nothing. It prints every file that would be exported (size and a short hash), every file or folder left out and why, and an **export digest**.
2. **Review.** The owner reads the whole list. An agent that runs the preview shows the owner the list and asks; the owner's yes in chat is the approval.
3. **Approve.** The same command with `--approve <digest>` rebuilds the plan from the vault as it is *now* and compares its digest with the one given. Any difference (a file edited, added or marked private since the preview, a different `--to`) refuses the export and writes nothing; run the preview again.

The digest covers the destination, the path, size and SHA-256 of every exported file and the path and reason of every exclusion. The files are written from the same bytes the digest was computed from.

`--path` is relative to the vault root, uses `/`, and may be repeated (up to 50). Naming the vault root, a path outside the vault or a path that is never exported (below) is refused. Overlapping selections export each file once, and their order does not change the digest.

### What is never exported

| Left out | Rule |
|---|---|
| Git metadata | Any `.git` folder or file, `.gitignore`, `.gitattributes`, `.gitmodules`, `.gitkeep`. The export is not a repository and has no history |
| Framework and derived files | `.lares/` (including `.lares/state/`), `derived/`, any `node_modules/` |
| `workspaces/` | The vault's reserved root for data that is not part of the vault. Selecting it is refused; nothing under it is ever read |
| Private classes | Any file under a folder named `private`, `restricted` or `local-only` (any case, at any depth) |
| Agent instruction files | `AGENTS.md`, `CLAUDE.md` |
| Credential files | `.env` and `.env.*`, `.netrc`, `.pgpass`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, and `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.kdbx`, `*.keystore`, `*.jks` |
| Operating system metadata | `.DS_Store`, `Thumbs.db`, `desktop.ini` |
| Notes and datasets marked not shareable | Markdown frontmatter with `private` (other than false, no or empty), `audience` other than `shareable`, or `processing` other than `standard`; the first Markdown table or a CSV with those columns where any row is withheld (the whole file goes, because the rest of the file could quote the row). These are the discovery rules in [`spec/contract.md`](../../spec/contract.md#local-discovery-conventions), applied to export |
| Files that cannot be checked | Binary files and anything that is not valid UTF-8 text (the secret scan cannot read them), and files over 1 MiB |
| Files whose marks cannot be read | Frontmatter that does not parse, a privacy column in more than one table, or a malformed CSV whose header mentions one. A mark that cannot be read is treated as set |

Names are compared ignoring case, so a case-folding file system cannot reintroduce a hidden folder.

### Fail closed

- **Symlinks.** A symlink as a selection, in a selection's path, or anywhere inside a selected folder (even one named like an excluded folder) refuses the whole export. Links are never followed. Special files (sockets, pipes, devices) are refused too, and files are opened without following a link at the last step, then checked through the open handle.
- **Secrets.** Every file that would be exported, and its name, is checked with all the rules of the [secret scan](../security/secret-scan.md), whatever its path. A finding **blocks** the export: exit 1, no digest, nothing written. The output names the file, line and rule, never the value. Reword the text as a reference to the password manager, or leave the file out of `--path`. Files already left out are not scanned, so a secret in `private/` does not block.
- **Limits.** More than 2000 files, 16 MiB in total, 20 000 entries or 32 levels of folders refuses the export rather than truncating it.
- **Names.** A file name with a backslash or a control character is refused.
- **Errors.** An operating system error is reported without its text, because it can quote a private path.

### The destination

`--to` must be a **new** folder, in a folder that already exists, **outside the vault** and not containing it. An existing path (including a dangling symlink) is refused: an export never overwrites. The export is built in a hidden folder beside the destination and renamed into place, so a failure leaves no partial export. Folders and files are created owner-only (`0700` and `0600`); relax them yourself when you share.

The export contains the selected files at their vault-relative paths and one file, `LARES-EXPORT-MANIFEST.json`:

```json
{
  "format": "lares-export/1",
  "direction": "export-only",
  "generator": "lares 0.3.0",
  "note": "...",
  "approvedDigest": "<the reviewed digest>",
  "files": [{ "path": "areas/home/plan.md", "bytes": 24, "sha256": "..." }],
  "excluded": { "git-metadata": 1, "privacy-folder": 2 }
}
```

The manifest lists exported files and only the **number** of exclusions per reason, never the names of what was left out. It has no vault name, no absolute path and no clock, so the same plan gives the same bytes.

### One way, and never sent

- There is **no import from an export.** The manifest says so, and no command reads one.
- No Git repository is created, no remote is contacted, nothing is copied to a clipboard, a sync folder or another program. Getting the folder to its recipient is the owner's separate decision.
- The command is not a redaction tool. Prose inside an exported note is exported as written. Review the list, and open what matters.

## `lares scan`

Checks local files **before** they enter the vault, for example a bank export or a folder of notes from another tool, so a secret never reaches a file the vault's hooks protect only after the fact.

```sh
lares scan ~/Downloads/bank-export.csv ~/Downloads/old-notes
```

- **Read-only, local.** The same rules as the pre-write and pre-commit hooks ([secret scan](../security/secret-scan.md)), all of them, whatever the file is called. (Inside the vault, `sources/` only gets the credential rules; a file you have not imported yet gets everything.)
- **No values.** It prints the path, line, column and rule of each finding, with the rule's description. It does not print the value, a hint of it, or any line of the file.
- **No symlinks.** A symlink as a selection, below your current folder or the vault in a selected path, or inside a selected folder stops the command **before anything is scanned** (exit 2), so a partial result cannot look like a full one. Special files are refused the same way. Links in the folders above (for example a `/tmp` that is an alias) are resolved by the system.
- **`workspaces/`.** A selection inside the vault's `workspaces/` root is refused. A walk of a folder that contains it skips it and says so. `.git` and `node_modules` folders are also skipped, and counted in the output.
- **Not clean unless scanned.** A binary or UTF-16 file (it contains NUL bytes) or a file over 4 MiB is listed as **not scanned**, and the result is exit 1. More than 5000 files, 32 levels of folders or 100 selections is refused.

| Exit | Meaning |
|---|---|
| 0 | Everything was scanned and nothing matched |
| 1 | A finding, or a file that could not be scanned |
| 2 | Usage error or a refusal (symlink, `workspaces/`, a path that cannot be read) |

A clean result means the built-in patterns found nothing. It is not a guarantee: names, addresses and the content of images are not covered ([secret-scan limits](../security/secret-scan.md)).

## Limits and where this sits in the threat model

These commands reduce accidents; they do not defend against a hostile local process. They rely on the same file-system and hook boundaries as the rest of Lares ([threat model](../security/threat-model.md)). The `private`, `restricted` and `local-only` classes stop *this* export and Lares' search, not other readers of the vault ([`spec/contract.md`](../../spec/contract.md#local-discovery-conventions)). An export is a copy: once it leaves the machine, the vault's backup and encryption policy ([backup](backup.md)) no longer covers it.
