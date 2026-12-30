# Distribution and Evolution

**Status:** Setup, upgrade, app reset and local proposals are implemented. Decided items: source-only copy-and-own ([0002](../decisions/0002-source-only-copy-and-own-distribution.md)), lockfile and three-way merge ([0010](../decisions/0010-upgrade-lockfile-and-three-way-merge.md)), MIT license copied into each vault ([0012](../decisions/0012-mit-license.md)). Release review and approval are decided in [ADR 0018](../decisions/0018-release-authenticity-and-review.md); releases are unsigned since [ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md), which replaced its signing part with tag and commit pinning and the agent's review.

## Releases

Before tagging any release, including a patch, complete the [release checklist](../quality/testing.md#release-checklist) for the exact commit being published.

- Upstream publishes **tagged releases only** (semver, `vX.Y.Z`). One version covers the whole repository (spec, template, app, catalog). Each module also carries its own version in `module.yaml` (Decided). `/setup` and `/upgrade` MUST install a tag, never `main`.
- Each release has a `migrations/<version>.md` written for agents: what changed, the files affected, manual steps, and how to verify.
- **Implemented (LARES-067, [ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)):** releases are not signed. The maintainer creates and pushes an annotated tag; there is no allowed-signers file. Fresh setup and upgrade targets must be an annotated tag object that names the release and points at a commit (`ReleaseCache.checkTag` in `cli/src/release.ts`). Setup installs only the commit the user's agent reviewed (`lares setup --commit <sha>`, refused if the tag moved) and records it in `upstream.lock`. Upgrade accepts only a named, newer tag, and its base must still resolve to the locked commit with matching hashes. The trust that remains is the maintainer's GitHub account (two-factor authentication), HTTPS and the agent's review ([setup guide, step 3](../../setup/SETUP.md#3-fetch-and-review-the-release)).

## Upstream cache

An isolated bare Git cache holds exact tags in a temporary directory outside the vault. Lares reads Git objects directly and removes the cache on exit. The vault has no remote. Fetch uses the credential-free HTTPS origin recorded by setup. An explicit `--source` points to a local tagged checkout, including for private releases.

**Reading a release's files (`ReleaseCache.files`).** One `git ls-tree` lists the selected roots, and every entry is checked before any content is read: only regular files (`100644`, `100755`), never a symlink or submodule; a portable, canonical path (`safePath`); and no two paths that differ only by case. One `git cat-file --batch` then reads all the blobs, instead of a Git process per file (about 2.8 s against 18 ms for 441 files on macOS, and an upgrade reads two releases). The output is split by each record's declared size, never by its bytes, so NUL bytes and content that resembles a header cannot move a boundary. Each record must name the requested object ID and be a `blob`, the size and the newline after the content must agree, and missing objects, truncated output and output left over are refused. The input holds only object IDs that came from `ls-tree`. Files stay `Buffer`s, so binary content is read byte for byte. Tests: `tests/release.test.ts` (byte-identical content, one batch call, each refusal, malformed batch output).

## `upstream.lock`

**Implemented (LARES-033):** the model and rules in `core/src/lock.ts`, and the writer and integrity probe in `cli/src/lock.ts`. SHA-256 comes from platform crypto (Bun). Written only by `/setup`, `/upgrade` and `/reset-app`; a test rejects any other caller of the writer. Agents can't write it (`pre-write` denies it):

```yaml
upstream: { repository: <url>, tag: v0.3.0, commit: <sha> }
files:
  .lares/app/core/src/snapshot.ts: sha256:…   # hash of the upstream content, LF-normalized
  .lares/schemas/types/status.schema.json: sha256:…
```

A file is **locally modified** when its LF-normalized hash differs from the lock. Hashes always describe upstream content, never local edits. Vault-local files are never locked: `manifest.yaml`, `upstream.lock`, `CHANGES.md`, `.lares/app/CUSTOM.md`, `.lares/state/` and `node_modules/`.

`lares doctor` (safety part) checks integrity:

| Files | Modified | Missing | Added |
|---|---|---|---|
| Code that runs: `.lares/app/`, `.lares/hooks/`, `.lares/bin/`, `.lares/adapters/` | error `safety.framework-modified`, or warning `safety.framework-customized` when `.lares/app/CUSTOM.md` declares the path | error `safety.framework-missing` | error `safety.framework-added`, or the same warning when declared |
| Other upstream files: schemas, module `module.yaml`, `README.md`, area `AGENTS.md` | no finding: editing them is legitimate, and the upgrade merges them (ADR 0015) | warning `safety.framework-customized` | not checked: vault-local schemas are allowed |

A missing lock is `safety.lock-missing` and an unreadable one is `safety.lock-invalid`, both errors. `CUSTOM.md` declares a customization by naming the path in backticks, e.g. `` `.lares/app/ui/budget.tsx` ``.

## The `lares` command

`.lares/bin/lares` (POSIX `sh`) and `.lares/bin/lares.cmd` (Windows, not yet verified) are framework files. Each finds its vault from its own location and runs the vault's CLI with Bun. Started this way, the CLI refuses to run under a Bun other than the version `manifest.yaml` pins, and exits 2 with an install hint. Git hooks, agent adapters and the scheduled backup call `.lares/bin/lares` by path, so they don't depend on `PATH`. `/setup` puts one `lares` launcher on the user's `PATH` for all vaults: it finds the vault from the current folder and its parents, or `--vault`, and refuses outside a vault (LARES-069).

## Change summary gate (all flows that apply upstream code)

The CLI shows a plan and binds it to a digest of the commits, local inputs, file changes and guides. Review includes:

1. Code diff stats per area (core, cli, ui, desktop, schemas, skills, modules).
2. **New or changed dependencies** (`bun.lock`, `Cargo.lock` diff summary).
3. **New or changed hooks** (Git hooks, adapter configs, `lares hook` handlers), always called out explicitly because they run automatically.
4. Migration steps from `migrations/`.

Ordinary changes may be approved through the agent. Pass the CLI's printed `--approve ordinary:<digest>` argument after the user confirms. For changes to hooks, adapters, dashboard access or capabilities, permissions or dependencies, the vault owner runs `apply --terminal`. The CLI renders the plan itself and asks for a digest prefix. The pre-bash hook refuses the terminal path. Both checks are accident guards. A deliberate actor with control of a terminal can supply its input.

## `/setup` (J1)

**Implemented (LARES-031):** [`setup/SETUP.md`](../../setup/SETUP.md) is the agent's guide (interview, plan, checks, fetch, install, Codex trust). `lares setup` (`cli/src/setup.ts`) is the scripted part. It checks everything before writing anything:

- `--commit` is a full commit SHA: the one the agent reviewed (ADR 0021);
- the source is at an exact semver tag, and that tag is an annotated tag naming the release and pointing at the reviewed commit;
- the running Bun is the pinned one;
- the folder is new and not in a synced location (FDE is reported);
- Git has an identity.

It never deletes anything. `bun run e2e:setup` runs it end to end in CI: a throwaway clone with a local tag and a temporary `HOME`. Backups are configured right after it, with `lares backup` (LARES-032; the e2e script covers both: a backup to a local Restic repository and a byte-for-byte test restore). Not yet included: the desktop build (M4). The design below is the full target.

**Adapted to the use (LARES-065, [ADR 0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md)):** the interview starts with what the vault is for (`--use personal|freelance|work|mix`), then asks only names, language (`--language`), timezone, agents and the backup choice (`--backup offsite|local|external|none`; `none` needs a typed confirmation in the owner's terminal, `external` records backups the owner manages outside Lares and is approved in chat). The use and language go into `manifest.yaml` and fill the router's opening line, an example fact and the suggested areas (`core/src/vault-use.ts`). Modules are opt-in: none is installed unless named with `--modules`.

**The order, as implemented** (`setup/SETUP.md`, `cli/src/setup.ts`): interview (what the vault is for, names, language, timezone, agents, backup choice; modules only if asked) → checks (FDE, Git and its identity, Bun at the pinned version, Restic; Rust only for the desktop dashboard) → fetch the tag into the cache over HTTPS, note its commit, and **a brief look-over of Lares's own code** (network, credentials, scheduler and outside-the-vault effects named) → plan, with the resolved tag and commit → `bun install --frozen-lockfile` in the release checkout → the agent runs `lares setup --plan` for preflight (tag and commit, Bun, name, timezone, modules compatible with the release, a manifest that passes the schema, a new folder outside synced locations) → approval in chat with `--approve setup:<digest>` for local, offsite or external backup choices, or direct terminal confirmation (`--list-files` prints the full inventory) → copy `.lares/` and the chosen modules → vault files and `manifest.yaml` (written with the YAML library) → `bun install --frozen-lockfile` (15-minute timeout) → `git init` (no remote) and the hooks → agent adapters and skill links → `upstream.lock` → the `lares` launcher in `~/.local/bin` → `lares doctor` → the first commit. Afterwards, guided by `setup/SETUP.md`: Codex hook trust, `lares backup init`, `run` (a verified test restore) and `schedule`, and the dashboard (`lares dashboard --build` with Rust, or `lares serve --build`).

**The `lares` launcher on `PATH`** is the same for every vault: it runs the shim of the vault that contains the current folder (or of `--vault <path>`), and refuses outside a vault. Hooks and scheduled backups call each vault's absolute shim instead. A shim started by hand inside another vault, without `--vault`, refuses rather than act on its own vault.

## `/upgrade` (J6)

Run `lares upgrade plan --tag vX.Y.Z` from a clean vault. Lares verifies the locked base, checks that the target is a newer annotated release tag, and merges each framework file against that base. The plan names the installed and target commits and prints the `git diff` of Lares's files between them; the agent reviews the changed files with the same rules as setup (the `upgrade` skill), and the digest binds the approval to the target commit. This includes installed upstream modules and active agent configs. Local modules and scaffold data stay in the vault. Review the [migration guides](../../migrations/README.md) printed by the CLI. Perform required manual edits through the normal hooks and commit them before replanning. Any conflict or newly reserved name collision stops the plan before writing vault files.

For a legacy vault whose CLI lacks `upgrade`, fetch and review the target release using the [setup instructions](../../setup/SETUP.md#3-fetch-and-review-the-release). Use that reviewed CLI from its cache with an explicit `--vault`. The old tag must still match the locked commit and hashes. A vault from an earlier test run may still hold `.lares/upstream-signers`; nothing reads it.

Repeat the tag with `apply` and the appropriate confirmation. If the release pins a new Bun version, run the installed CLI entry point directly with that Bun version and the vault’s `bunfig.toml`, passing `--vault`. The current shim checks the old pin until the upgrade commits. Lares installs the candidate app's dependencies (and rebuilds the desktop dashboard only when this vault has it built, or with `--desktop`, so Rust stays optional), checks the resulting contract and safety, writes the upstream lock and commits through the Git hooks. Changed inputs invalidate the plan. If the active Codex hooks changed, review and trust them again with `/hooks`.

For an interrupted apply, inspect `.git/lares-evolution/plan.json` and compare the recorded HEAD and paths with `git status` and the current HEAD. If the commit did not complete, restore only the recorded tracked files and index entries from the recorded HEAD after retaining any intervening edits. Remove any reviewed additions left by that apply after checking their contents. If the commit completed, keep it and finish the frozen install and dashboard rebuild. Clear the marker only after verifying the vault with `lares doctor`. A marker directory without a plan means the operation had not started writing reviewed files.

## `/reset-app`

Run `lares reset-app plan` to see modified files and CUSTOM.md feature headings. Preview with `--full`, repeated `--path` or repeated `--feature`, then repeat the selection with `apply` and the appropriate confirmation. Full reset restores locked app files, including LICENSE, and removes declared app additions after review. Declare any other app additions before retrying a full reset. Selective reset leaves other features alone. Reset restores the pinned release without advancing the lock.

## Removal preview (proposed for v0.7.0)

`lares uninstall --plan --vault <absolute-path> --mode app|detach|demo` is a read-only inventory. The owner selects one vault and one scope. The report distinguishes identified artifacts, preserved items, uncertain ownership and blockers. There is no apply step.

- **App.** A display name alone cannot identify an installation. On macOS, check the bundle's vault binding even if the owner renamed the app. A build folder can contain local work. Never follow links to identify removal candidates.
- **Detach.** Keep the owner's files, history and customizations. The upstream lock describes the original release, not every file the owner may have added. Review Git hooks, agent integrations and backup jobs before detaching anything. A launcher or tool may serve several vaults.
- **Demo.** Block whole-vault cleanup without proof that the vault was created as disposable and remains so. A folder name or sample note cannot prove this.

The preview does not inspect credentials or query the scheduler. An unknown backup schedule must never be reported as inactive.

## `/propose`

Run `lares propose plan --path <path>` for each selected schema, view, skill, supported module file or app source file. Lares maps installed paths back to the source repository and builds a patch against the verified locked release for existing upstream files. The selection excludes vault content, scaffold data, local configuration, raw sources, binaries, symlinks and build output.

The CLI screens paths, selected text, the patch and the issue draft. It applies the secret rules to app code too. Personal-data heuristics check names from `about/`, addresses, emails, phone numbers and account or identity numbers. Findings give a rule and line number. The heuristics can miss personal data, so review every line and use fictional examples.

If the scan stops, rewrite the examples in conversation and place sanitized files in a named folder under `.lares/state/`. Mirror vault-relative paths and optionally include `issue.md` there with the proposed description and verification steps. Use `--draft .lares/state/<name>` to review those replacements. After reviewing the full patch and issue text, repeat the selection with `write --path <path> ... --approve <digest>`. The CLI saves `change.patch` and `issue.md` in the ignored local folder `.lares/state/proposals/<digest>/`. Sending the result upstream is a separate step that requires explicit authorization.

## Personalization in v0.4.0

Setup binds the optional app label into the reviewed plan. Owner drafts under `custom/ui/` stay outside the release. `lares ui plan` and `lares ui apply --approve ordinary:<digest>` review and copy only Surface.tsx and surface.css to the personal dashboard source and declare the paths in CUSTOM.md. Normal three-way upgrade and reset rules apply. See [personalization](../operations/personalization.md).

## Reviewed interface source (v0.4.6)

`lares ui` has two reviewed routes. `plan` and `apply` with no path keep the v0.4.0 behaviour for `custom/ui/Surface.tsx` and `surface.css`. `lares ui draft <relative-path>...` copies the active source of selected presentation files into `custom/ui/edits/<base-content-hash>/<relative-path>` without overwriting and prints the paths. `lares ui plan <relative-path>...` prints the git diff commands and a digest and refuses a stale base. Its import and boundary checks are heuristic text matching that catches honest mistakes. They are not a sandbox and can miss obfuscated code, so the owner's and agent's review is the control. The real limits are the dashboard's CSP, frozen realm, read-only vault port and Rust layer. `lares ui apply <relative-path>... --approve ordinary:<digest>` copies the reviewed files and declares them in `CUSTOM.md`. The allowed set is fixed in [dashboard](dashboard.md#reviewed-interface-source-v046). Core, hooks, adapters, access layers, hardening and tests are not reachable.

An upgrade plan lists locally modified `.lares/app/` files that a release also changes, including a release that converges on the same change (`identical`, `merged` or `conflict`). Other framework files are not reported, and only a CLI installed at v0.4.6 or newer reports overlaps: upgrading from v0.4.5 shows conflicts only, so compare by hand. Agents compare semantics and decide with the owner. The CLI never discards a local edit automatically. Reviewed UI code is trusted code running with the dashboard's privileges, which is a different level from the protected core.

**Conflict recovery.** A `conflict` stops the upgrade before any file is written, and an agent can't edit `.lares/app/`. The supported route, in the `upgrade` skill, is: (1) commit outstanding work and create a local ref on that commit, and save each conflicting presentation file's current version with `lares ui draft <path>`, so the edit is recoverable from Git and from `custom/ui/edits/`; (2) stop for any path outside the selectable set, since an agent can't reapply it; (3) compare the edit with the release's change and let the owner choose; (4) only with approval for the named paths, `lares reset-app plan --path <path>` (preview only) and then `lares reset-app apply --path <path> ... --approve ordinary:<digest>` (or `--terminal` when security-relevant), which commits by itself, drops every local edit in those files until reapplied and leaves their `CUSTOM.md` declaration; (5) `lares upgrade plan` and `apply` again; (6) `lares ui draft <path>` on the new release, reapply the edits still needed by meaning, then `ui plan`, review and `ui apply`; (7) rebuild, `lares doctor`, commit. Drafts made on the old release are stale and kept until the owner decides. The shared `Dashboard source edits` feature lists every file edited through `lares ui`, so `reset-app --feature` on it resets all of them and is never used to undo or recover one edit.

**Upgrading from v0.4.5 to v0.4.6 is security-sensitive** because it changes `cli/src/ui.ts`, `cli/src/main.ts` and `cli/src/upgrade.ts` (the upgrade planner) and `core/src/index.ts` (exports and the core version), all of which are reviewed as code: use `lares upgrade apply --tag v0.4.6 --terminal`. See [the guide](../../migrations/v0.4.6.md).

**Upgrading from v0.4.6 to v0.4.7 requires terminal confirmation.** The installed planner flags `core/src/index.ts`, which updates the version and exports area ordering helpers. Review the complete plan, including changes to the dashboard and any local overlaps, then use `lares upgrade apply --tag v0.4.7 --terminal`. See [the guide](../../migrations/v0.4.7.md).

**Upgrading from v0.5.0 to v0.5.1 requires terminal confirmation.** The installed planner flags `core/src/index.ts`, which updates the version, and `desktop/vault-access/src/settings.rs`, whose settings check now lets a start route begin with `groups` (the page of a sidebar group). The thumbnail fix is in `desktop/ui/src/lib/chart-theme.ts`, and the group pages are in the interface and in `core/src/sidebar.ts`. Review the complete plan and any local overlap with those files, then use `lares upgrade apply --tag v0.5.1 --terminal`. See [the guide](../../migrations/v0.5.1.md).

**Upgrading from v0.5.1 to v0.5.2 requires terminal confirmation.** The installed planner flags `core/src/index.ts`, which updates the version, and the desktop crate and shell (`desktop/vault-access/` and `desktop/src-tauri/`: a new `open_local_document` command, its declaration and its capability), as they change what the dashboard may do. Review the complete plan and any local overlap with the interface files, then use `lares upgrade apply --tag v0.5.2 --terminal`. See [the guide](../../migrations/v0.5.2.md).

## Local first, upstream optional

The installed agent solves a need in the vault first and never edits `.lares/app/` directly. It may offer once afterwards to prepare an upstream issue or patch (`/propose`, above). `lares propose plan --path <path> ...` only previews: it screens the selection and prints the patch and issue text. After the owner has read all of it and confirmed, `lares propose write --path <path> ... --approve <digest>` saves them under `.lares/state/proposals/`. That saves files and sends nothing. Sending is a separate action that needs the owner's explicit authorization.

## Review prompts (v0.4.5)

For supported backup choices setup shows the agent the exact approval argument. Ordinary upgrades use one explicit approval after review. Security-sensitive upgrades keep terminal confirmation, including changes to the dashboard hardening script. A changed plan requires a fresh review.
