# Unreleased changes (to fold into the next release guide)

The maintainer moves these notes into `vX.Y.Z.md` before tagging the next release. No manual step is required.

## Views: table, stat and board kinds, and area tabs (LARES-064, ADR 0019)

- **Changes:** `.lares/schemas/framework/view.schema.json` accepts `table`, `stat` and `board` views besides `chart`, and `placement: { area, tab }`. `.lares/schemas/types/status.schema.json` accepts an optional `tabs:` list. Doctor has a new error, `view.unknown-field`, for a table, stat or board view that names a field its source doesn't have. A new skill, `.lares/skills/lares-views/`, holds the view format and the chart guide.
- **Affected paths:** `.lares/schemas/framework/view.schema.json`, `.lares/schemas/types/status.schema.json`, `.lares/skills/lares-views/`, `.lares/app/`.
- **Existing vaults:** every existing view and status note stays valid. Nothing needs editing.
- **Optional:** ask your agent to review your views with the `lares-views` skill (sorting, units in titles, no hex colours), or to add tabs to an area.
- **Verification:** `lares doctor --only contract` reports no `view.*` issue; the dashboard shows the area tabs.

## Personal, freelance and work vaults; the backup choice; links (LARES-065, ADR 0020)

- **Changes:**
  - `.lares/schemas/framework/manifest.schema.json` accepts optional `vault.use` (`personal`, `freelance`, `work`, `mix`), `vault.language` (a tag such as `en`) and `backup.mode` (`offsite`, `local`, `none`) with `backup.confirmed` (the date `none` was confirmed).
  - New command `lares backup none`: records "no backup" after you type `this machine is the only copy` in your own terminal. Doctor then shows one warning, `backup.none`, instead of the backup errors. `lares backup init` switches back at any time.
  - New skill `.lares/skills/lares-trackers/`: keeping a dataset of tickets from Jira, Linear or GitHub in sync by hand, with the tracker's own CLI.
  - Dashboard: https links in notes are chips with a service icon and a short label (a ticket key, `owner/repo#n` or the domain) and open your browser; links to other vault pages open inside the app, including from the agenda item sheet; https values in tables and boards are chips. Nothing is fetched for a link. The sidebar's Views entry is one link to the views grid. The desktop app has one new command, `open_external_link` (https only), in `capabilities/main.json`.
- **Affected paths:** `.lares/schemas/framework/manifest.schema.json`, `.lares/skills/lares-trackers/`, `.lares/app/` (including `desktop/src-tauri/capabilities/main.json` and `desktop/vault-access/`).
- **Existing vaults:** nothing needs editing. A vault without `backup.mode` behaves as before. `/upgrade` links the new skill for your agents, like the others.
- **Optional:** record your choices: `vault.use` and `vault.language` in `manifest.yaml` (by hand or with your agent), and either a backup target (`lares backup init`) or `lares backup none`.
- **Verification:** `lares doctor` reports no `backup.config-invalid`; `lares backup status` shows the mode; in the dashboard, an https link in a note shows as a chip.

## Dashboard settings

- The dashboard's own settings file (outside the vault) accepts only its listed keys and values; any other entry written by an older version is ignored and replaced on the next change.

## Publish-gate preparation (LARES-066)

- **Changes:** no format or behavior change in the vault. `.lares/bin/lares.cmd` has a reworded comment (Windows is experimental in v0.1). `.lares/app/THIRD-PARTY-NOTICES.md` now points to the license check of installed packages.
- **Affected paths:** `.lares/bin/lares.cmd`, `.lares/app/THIRD-PARTY-NOTICES.md`, `.lares/app/core/test/purity.test.ts` (resolves its folder with `fileURLToPath`, which also works on Windows).
- **Existing vaults:** nothing needs editing.
- **Platforms:** macOS is the supported platform; Linux and Windows are experimental in v0.1.
- **Project policies:** security problems are reported only through GitHub private vulnerability reporting (`SECURITY.md`). Issues and discussions are welcome; pull requests are not accepted before v1, and from then on commits need a DCO sign-off (`CONTRIBUTING.md`).
- **Verification:** `lares doctor` reports no errors.

## Releases are not signed; setup and upgrade pin the reviewed commit (LARES-067, ADR 0021)

- **Changes:**
  - Releases are annotated tags without signatures. There is no `release/allowed-signers` file and no signing fingerprints, and the CLI no longer reads `.lares/upstream-signers`.
  - `lares setup` takes `--commit <sha>`, the release commit your agent reviewed, instead of `--signers`. It refuses a tag that is not an annotated release tag or that now points at another commit, and records the commit in `.lares/upstream.lock` as before.
  - `lares upgrade plan` accepts only a named, newer annotated release tag, and prints the installed and target commits and a `git diff` command for reviewing the changed Lares files. The `upgrade` skill walks your agent through that review.
  - `lares dashboard --self-test` works on any vault: on a vault other than the demo it runs the checks every vault passes, instead of timing out.
- **Affected paths:** `.lares/app/cli/src/` (`release.ts`, `setup.ts`, `upgrade.ts`, `evolution.ts`, `hook.ts`, `change-plan.ts`, `main.ts`), `.lares/app/core/src/lock.ts`, `.lares/app/desktop/ui/src/`, `.lares/skills/upgrade/SKILL.md`.
- **Existing vaults:** nothing needs migrating. A vault created by an earlier test run may still contain `.lares/upstream-signers`; nothing reads it any more, and you can delete it and commit the deletion. (No such vault is in real use.)
- **Verification:** `lares doctor` reports no errors; `.lares/upstream.lock` names the tag and commit you installed.

## Fixes from the independent review (LARES-069)

- **Changes:**
  - The `lares` command on your `PATH` is now a launcher for all your vaults: it runs the vault that holds the current folder (or `--vault <folder>`) and refuses outside a vault. `/setup` writes it; an older forwarder is replaced the next time setup runs, and a file there that Lares didn't write is left alone.
  - `.lares/state/backup-status.json` now records each target's repository and its Restic ID. After the upgrade, each target counts as unverified until its next backup and check run. A target moved to another repository also starts unverified.
  - `lares backup init <target>` reconnects a target that `manifest.yaml` already lists (a restored vault, a new machine), without creating a repository. Repository addresses with a password or token inside are refused; configure that access outside the vault (SSH keys, `rclone config`, the provider's environment variables).
  - `lares import --write` takes a lock in `.lares/state/`, so imports started together no longer lose rows.
  - The module ranges are now `>=0.0.0 <0.2.0-0`, so the `v0.1.0-beta` prereleases are accepted.
  - The turn-end commit leaves out a file you staged yourself and tells the agent why.
  - `lares upgrade` and `lares reset-app` rebuild the desktop dashboard only if this vault has it built, or with `--desktop`.
- **Affected paths:** `.lares/app/` (`cli/src/`, `core/src/`, `desktop/ui/src/`), `.lares/skills/lares-doctor/SKILL.md`, `modules/*/module.yaml`.
- **Existing vaults:** nothing needs editing. Run `lares backup check` once after upgrading so the status shows verified again.
- **Verification:** `lares doctor` reports no errors after `lares backup check`; `lares backup status` shows the repository for each target.
