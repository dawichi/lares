# Distribution and Evolution

**Status:** Proposed design. Decided items: source-only copy-and-own ([0002](../decisions/0002-source-only-copy-and-own-distribution.md)), lockfile and three-way merge ([0010](../decisions/0010-upgrade-lockfile-and-three-way-merge.md)), MIT license copied into each vault ([0012](../decisions/0012-mit-license.md)). Release signing is open ([Q-001](../questions.md)).

## Releases

- Upstream publishes **tagged releases only** (semver, `vX.Y.Z`). One version covers the whole repository (spec, template, app, catalog). Each module also carries its own version in `module.yaml` (Decided). `/setup` and `/upgrade` MUST install a tag, never `main`.
- Each release has a `migrations/<version>.md` written for agents: what changed, the files affected, manual steps, and how to verify.
- Release signing (for example SSH-signed tags plus a published allowed-signers file) is **decided before the first public release** ([Q-001](../questions.md)). Until then, tags are plain.

## Upstream cache

Upstream code is fetched into a **cache outside the vault's Git repository** (proposed: `<OS cache dir>/lares/upstream/<tag>/` via a shallow clone of the tag or the tag tarball). The vault **never** gets a Git remote. The cache is deleted after the operation.

## `upstream.lock`

Written only by `/setup`, `/upgrade` and `/reset-app`:

```yaml
upstream: { repository: <url>, tag: v0.3.0, commit: <sha> }
files:
  .lares/app/core/src/snapshot.ts: sha256:…   # hash of the upstream content, LF-normalized
  .lares/schemas/types/status.schema.json: sha256:…
```

A file is **locally modified** when its LF-normalized hash differs from the lock. Hashes always describe upstream content, never local edits.

## Change summary gate (all flows that apply upstream code)

Before applying anything, the agent shows and the user confirms:

1. Code diff stats per area (core, cli, ui, desktop, schemas, skills, modules).
2. **New or changed dependencies** (`bun.lock`, `Cargo.lock` diff summary).
3. **New or changed hooks** (Git hooks, adapter configs, `lares hook` handlers), always called out explicitly because they run automatically.
4. Migration steps from `migrations/`.

## `/setup` (J1)

Interview (vault name and location, agents used, modules, backup targets) → plan → checks (OS, FDE, the location is not in a synced folder, Git, Bun at the pinned version, Rust and the platform webview dependencies, e.g. `webkit2gtk` on Linux) → fetch the tag into the cache → copy `template/` and the chosen modules → `git init` (no remote) → set `core.hooksPath` → install agent adapters (and guide the user through Codex hook trust) → `bun install --frozen-lockfile` → build the desktop app → write `upstream.lock` and `manifest.yaml` → configure Restic targets and the scheduler → **run a backup and a test restore** → `lares doctor` clean → first commit.

## `/upgrade` (J6)

Fetch the old tag (from the lock) and the new tag into the cache → compute the per-file status (unchanged locally / modified locally / deleted locally / new upstream) → **3-way merge** (base = old tag, ours = vault, theirs = new tag) → use `CUSTOM.md` and `CHANGES.md` to explain intent → show the change summary gate and the plan → apply after confirmation → run migrations → `bun install --frozen-lockfile`, rebuild, `lares doctor` → rewrite `upstream.lock` → commit. **On any conflict, the agent stops and explains it** and does not guess.

## `/reset-app`

- **Full:** restore every locked file under `.lares/app/` from the locked tag (dropping custom features after confirmation).
- **Selective:** list the custom features from `CUSTOM.md` and the modified files from the lock. Restore only the chosen files. `CUSTOM.md` features stay untouched unless the user selects them.
- `LICENSE` is always restored and kept.

## `/propose`

Turns a local structural change (a module, type, view or skill) into an upstream contribution **without personal data**:

- Only framework files are eligible (`.lares/` schemas, views, skills, modules, app code). Vault content files are never included.
- The agent replaces examples with demo-persona data, runs the secret scan and a personal-data heuristic (names from `about/`, account numbers, addresses), and shows the full patch.
- The output is a local patch plus issue text. Submitting it (for example via `gh`) is a separate step that needs explicit user approval.
