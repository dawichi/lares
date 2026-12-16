# Backup and Recovery

**Status:** External mode implemented in v0.3.0 (below). Policy decided ([0004](../decisions/0004-data-never-leaves-unencrypted.md)); the backup choice decided in [0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md) and implemented in LARES-065. Mechanics implemented in LARES-032 (`lares backup`, `core/src/backup.ts`, `core/src/backup-schedule.ts`). The real OS credential stores, scheduler activation and notifications are verified by the maintainer on each OS at the publish gate (LARES-080); tests use fakes and check those parts as text.

## The choice

Backups are the owner's choice, made during `/setup` (`--backup`) and recorded in `manifest.yaml` as `backup.mode`:

| Mode | What | Rule |
|---|---|---|
| `offsite` | Encrypted Restic backups, at least one copy off this machine (`sftp:`, `rclone:`, `s3:`… or a synced folder of ciphertext), ideally plus an external disk | The recommendation. Real data goes in only after a verified backup |
| `local` | Encrypted Restic backups to a local or external disk only | Real data goes in only after a verified backup. A fire, a theft or a lost bag can take the disk with the machine |
| `external` | Backups made and managed outside Lares (Time Machine, an OS or NAS tool, a cloud-sync service, another backup program) | Approved by the owner in chat and recorded with its date. Lares can't see these backups, so it never reports them as verified |
| `none` | No backup: this machine is the only copy | Needs an explicit typed confirmation, recorded with its date |

```yaml
backup:
  mode: none
  confirmed: 2026-12-10
```

```yaml
backup:
  mode: external
  confirmed: 2026-12-16
  description: Time Machine to a NAS   # optional
```

- **Recording `none`:** `lares backup none` (or `lares setup --backup none`) explains the risk and asks the owner to type `this machine is the only copy` **in their own terminal**. Without a terminal (a pipe, a script, an agent's shell) it is never confirmed and nothing changes. It is refused while targets are configured: remove them from `manifest.yaml` first.
- **Recording `external`:** `lares backup external [--description <text>]`, run by the agent after the owner approved it in chat (`lares setup --backup external` does the same at setup, approved with the plan's digest). No terminal, Restic, password or scheduler is involved, and Lares starts nothing. It is not a risk acknowledgement like `none`: the owner says another tool makes the backups, so there is nothing to type. The description is optional: one plain line of at most 120 characters that names the tool or service. It is committed, so never a password, a token or an address with a sign-in (the command refuses those). Running it again with the same text changes nothing; with a new `--description` it changes the text and keeps the original date. It is refused while Lares-managed targets are listed: remove them from `manifest.yaml` first.
- **Doctor with `external`:** one informational note, `backup.external`, that stays for as long as the record stands and never blocks a commit. It says the backups are managed outside Lares, quotes the description and the date, and says Lares can't see them: it doesn't know whether they run, how recent they are or whether a restore works. Lares doesn't read, run or check anything outside the vault, so it makes no claim beyond what the owner said. Test a restore yourself now and then.
- **Doctor with `none`:** the `backup.*` errors are replaced by one warning, `backup.none`, that stays for as long as the choice stands. It never blocks a commit.
- **Switching:** on an existing vault, any direction, at any time:
  - to Lares-managed backups from `none` or `external`: `lares backup init` (the first target ends the record: the mode becomes `local`, or `offsite` for a remote repository; adding a remote target to a `local` vault makes it `offsite`);
  - to `external` from `none`, or from a vault with no choice or no targets: `lares backup external`;
  - to `external` from Lares-managed targets: remove the targets from `manifest.yaml` yourself, then `lares backup external`. Lares never deletes a repository, a password or a schedule it created; unneeded ones stay yours to remove;
  - to `none` from `external`: `lares backup none`, with the typed phrase in your own terminal, as always. It drops the external description.
- **No mode** (a vault from before the choice existed, or a setup without `--backup`): everything works as before; no target is a `backup.unconfigured` warning.
- The mode is the owner's stated intent. Doctor doesn't try to tell whether a local path is in fact off the machine.

## Policy

- With `external`, Lares makes no backups at all. It records the owner's statement and shows the note above, nothing more. Its own rules (Restic, a verified restore, the exclusions below) don't apply to a backup it doesn't make: whether that tool encrypts, excludes `.lares/state/` or keeps `.git/` is for the owner to check.
- With `offsite` or `local`, backups use **Restic** to every configured target (any number, for example a local disk and one or more cloud storages reached through a synced folder or rclone). This includes the local copy: no unencrypted copy exists anywhere.
- The vault itself is never inside a synced folder. A Restic repository may be, because it holds only ciphertext. A repository inside the vault is refused.
- Each target's password lives in a **password manager and on paper**, never in the same account that hosts that backup. The OS credential store keeps a third copy for unattended runs.
- Excluded from backups: `workspaces/`, `derived/` and `.lares/state/` at the vault root, and every `node_modules/`. Included: everything else, including `.git/`. Build output (`dist/`, `target/`) joins the list with the desktop app (M4).
- **A backup counts only once a test restore has matched the vault.**

## Commands

| Command | What it does |
|---|---|
| `lares backup init <target> --repository <repo>` | Asks for the password (twice, echo off), or reads the first line of stdin when piped, for example from a password manager's CLI. Opens the repository if it exists (a wrong password changes nothing) or creates it (at least 12 characters). Then saves the password in the OS credential store, checks that Restic can read it back, and adds the target to `manifest.yaml`. A repository address with a password or token in it is refused ([Remote targets](#remote-targets)) |
| `lares backup init <target>` | Reconnects a target that `manifest.yaml` already lists (a restored vault, a new machine): opens its repository with the password you type, never creates one, saves the password in this machine's credential store and leaves the manifest unchanged ([Recovery](#recovery-j7)). With `--repository`, the address must match the listed one |
| `lares backup run [target] [--notify]` | Backs up every target (or one). Monthly, or when never done: `forget --prune` (7 daily, 8 weekly, 24 monthly), `check --read-data-subset=5%` and a test restore. `--notify` shows an OS notification on failure; the scheduler uses it |
| `lares backup check [target]` | Backs up, runs `restic check --read-data-subset=5%`, then restores into a temporary folder and compares it with the vault |
| `lares backup status [--json]` | The last backup and last verified restore of each target, plus doctor's backup findings. No network, no password |
| `lares backup schedule [--at HH:MM]` | Writes the daily scheduler definition (default 13:00) and prints the command that activates it. Lares never runs that command itself |
| `lares backup none` | Records the "no backup" choice after the owner types the confirmation phrase in their own terminal ([The choice](#the-choice)) |
| `lares backup external [--description <text>]` | Records backups managed outside Lares, once the owner approved it in chat ([The choice](#the-choice)). `run`, `check` and `schedule` then say there is nothing for Lares to run; `status` repeats that Lares has not verified them |

Targets live in `manifest.yaml`:

```yaml
backup:
  targets:
    - name: usb-disk
      repository: /Volumes/BackupDisk/brain
    - name: cloud
      repository: rclone:remote:brain
```

### Remote targets

`manifest.yaml` is committed, so a repository address must not carry a secret. `lares backup init` refuses, and doctor reports as `backup.config-invalid`:

- a user name, password or token in an HTTP(S) address: `rest:https://user:token@host/…`, `s3:https://key:secret@host/…`;
- a password in an `sftp://` address;
- inline rclone parameters: `rclone::s3,secret_access_key=…:bucket`.

Plain SSH user names stay allowed: `sftp:robin@host:/backups/brain`, `sftp://robin@host/backups/brain`. Configure the sign-in outside the vault instead:

- **sftp:** SSH keys and `~/.ssh/config` (host, user, key file);
- **rclone:** a named remote from `rclone config` (`rclone:remote:brain`); rclone keeps its own configuration file;
- **s3, b2, azure, gs:** the provider's standard environment variables or credentials file (for example `~/.aws/credentials`). Lares removes only `RESTIC_*` variables before running Restic, so these still reach it. A scheduled job doesn't get your shell's variables: prefer the credentials file.

If an address with a secret was already committed, change that password or token: it stays in the vault's Git history and in its backups.

Cloud-provider setup beyond what Restic supports natively is out of scope.

## Password handling

The password never appears in argv, in an environment variable, in a log or in a file inside the vault:

- **During `init`**, Restic receives it on stdin. The credential store receives it on stdin too:
  - macOS: `security -i`, with the password as hex;
  - Linux: `secret-tool store`;
  - Windows: an encoded PowerShell script that calls `CredWrite`.
- **Afterwards**, Restic reads it through `RESTIC_PASSWORD_COMMAND`, which holds only the lookup command:

  | OS | Lookup command |
  |---|---|
  | macOS | `security find-generic-password -s lares-restic -a lares/<vault>/<target> -w` |
  | Linux | `secret-tool lookup service lares-restic account lares/<vault>/<target>` |
  | Windows | Encoded PowerShell calling `CredRead` on the generic credential `lares-restic:lares/<vault>/<target>` |

- **Every Restic run gets a scrubbed environment.** All `RESTIC_*` variables except `RESTIC_CACHE_DIR` are removed, so another Restic setup on the same machine (its repository, password or password file) is never used.
- **`lares backup` refuses a `--password` argument.**

## Test restore

Lares restores the snapshot it just made into a new private temporary folder outside the vault. It compares every file (bytes and executable bit) and symlink with the vault, then deletes the folder.

- **Files changed after the snapshot started** (vault modification time) can't be compared. They are counted and reported, not treated as failures, so a backup made while the user or an agent is working still verifies.
- **A file deleted since the snapshot** is not a failure.
- **A mismatch is retried once** with a fresh backup, in case a file was renamed during the run. If the retry also mismatches, the verification fails: it is recorded, and with `--notify` it notifies.

## Status and `doctor`

Each run writes `.lares/state/backup-status.json`. Per target, it records the repository address and Restic's repository ID (from `restic cat config`), and these times:

- the last success and its snapshot;
- the last verified restore;
- the last maintenance;
- the last error, with its step and message.

Times count only for the repository they were recorded for. A target whose address in `manifest.yaml` differs from the recorded one, a status written before addresses were recorded, or a repository whose ID changed (another repository under the old name, or one created again at the same address) starts over: no backup, no verified restore, maintenance due. `lares backup init` resets the target's times the same way, and `lares backup run` and `check` compare the ID before every backup.

Agents can't write the status file: `lares hook pre-write` denies it, as it does `.lares/app/`, so an agent can't silence a stale backup by accident. Like every hook, this is accident protection, not a sandbox: a shell write is not caught. `lares doctor` reads the status file without network or passwords; `--only backup` runs just this part. Backup findings never block a commit: `doctor --staged`, which the Git pre-commit hook runs, skips them.

| Code | Severity | When |
|---|---|---|
| `backup.unconfigured` | warning | No target in `manifest.yaml`, and no `none` choice recorded |
| `backup.none` | warning (stays) | The owner chose no backup (`backup.mode: none`); replaces every other backup finding |
| `backup.external` | info | The owner records backups managed outside Lares (`backup.mode: external`); replaces every other backup finding. Lares can't verify them |
| `backup.config-invalid` | error | The `backup:` section is invalid (an unknown mode, `none` or `external` without its date or with targets, a description on another mode or one that isn't a plain line) |
| `backup.status-invalid` | error | The status file can't be read |
| `backup.missing` | error | A target has no successful backup on this machine |
| `backup.stale` | warning after 3 days, error after 14 | Age of the last successful backup |
| `backup.unverified` | error if never verified, warning after 45 days | No test restore has matched the vault (recently) |
| `backup.failing` | warning | The last backup, maintenance or verification failed after the last success |

## Scheduler

`lares backup schedule` writes one definition. Each runs the vault's shim with `backup run --notify` daily, and runs a missed run at the next start.

| OS | Files | Activation (run by the user) |
|---|---|---|
| macOS | `~/Library/LaunchAgents/lares.backup.<vault>.plist` (output to `.lares/state/backup.log`) | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/lares.backup.<vault>.plist` |
| Linux | `~/.config/systemd/user/lares-backup-<vault>.service` and `.timer` (`Persistent=true`) | `systemctl --user daemon-reload && systemctl --user enable --now lares-backup-<vault>.timer` |
| Windows | `%LOCALAPPDATA%\lares\backup-<vault>.xml` (UTF-16, `StartWhenAvailable`) | `schtasks /Create /TN "Lares\backup-<vault>" /XML "%LOCALAPPDATA%\lares\backup-<vault>.xml" /F` |

The job's PATH holds the folders of Bun and Restic. On failure, the OS notification is sent with `osascript` (macOS), `notify-send` (Linux) or a PowerShell toast (Windows).

## Recovery (J7)

On a new machine (or after a disk loss), with the target's password from your password manager or paper copy. The end-to-end test runs exactly these steps (`bun run e2e:setup`, "recovery:" checks).

1. Install Git, Restic and the Bun version that `.lares/manifest.yaml` pins (`bun:`; check it in the restored file after step 2 if you don't remember it).
2. Restore the latest snapshot. Restic asks for the password:

   ```sh
   restic -r <repository> restore latest --target ~/<vault>
   ```

   Snapshots hold the vault's contents at their root, `.git/` included. Not restored, because backups exclude them: `derived/`, `.lares/state/`, `node_modules/` and desktop build output.
3. Reinstall the vault's dependencies from its lockfile:

   ```sh
   cd ~/<vault>/.lares/app && bun install --frozen-lockfile
   ```

4. From the vault folder, point Git at the vault's hooks: `.lares/bin/lares hooks install`.
5. Reconnect each target listed in `manifest.yaml`: `.lares/bin/lares backup init <target>` (no `--repository`). It opens the existing repository with the password you type (it never creates one), saves the password in this machine's credential store and leaves `manifest.yaml` unchanged. A target that is not in the manifest yet is added with `--repository`, as usual.
6. `.lares/bin/lares backup check`: a backup and a test restore from this machine. Until it passes, doctor reports `backup.missing`: verification times are kept per machine and per repository, never restored.
7. `.lares/bin/lares doctor`: no errors expected.
8. `.lares/bin/lares backup schedule`, then run the activation command it prints.
9. Agents: the vault's adapter files (`.claude/settings.json`, `.codex/hooks.json`) are restored with it. Codex asks you to trust the project and its hooks again on a new machine. If you use the desktop dashboard, rebuild it with `lares dashboard --build`.

The `lares` command on `PATH` is a launcher that `/setup` writes, outside the vault. Until a `/setup` writes it on this machine, run `.lares/bin/lares` from the vault folder, as above.

## Failure modes

| Failure | Detection | Response |
|---|---|---|
| Target unreachable | Run error and notification; `backup.failing`, then `backup.stale` | Fix the target; the other targets still provide coverage |
| Repository corruption | Monthly `check` and test restore | Restore from another target; re-initialize the target |
| Lost password | Can't open the repository | That target is unrecoverable. This is why paper copies and several targets exist |
| Scheduler not running | `backup.stale` | Run `lares backup schedule` and activate it again |
| External backup stops running, fails or can't be restored | Not detected: `backup.external` only repeats that Lares can't see it | Check the tool yourself, and test a restore now and then. `lares backup init` switches to backups Lares verifies |

## Verification

- **`bun run test`:**
  - the external mode: parsing, the description rules, the doctor message, switching in each direction and the commands' refusals, in `core/test/backup.test.ts`, `cli/test/backup.test.ts` and `tests/setup.test.ts`; none of them runs Restic or touches a credential store or scheduler for it;
  - unit tests with a fake Restic, a fake credential store and a fake notifier, which check that the password never reaches argv or any environment value;
  - the scheduler definitions and the credential-store and notification commands, as text.
- **`bun run e2e:setup` (CI, Linux):**
  - the pinned Restic release in a temporary `HOME`, with the repository and its cache in the temporary directory and a throwaway password in a 0600 test store outside the vault;
  - `init`, `run`, then an independent `restic restore` compared with the vault byte for byte;
  - doctor's missing and stale findings, the schedule written but never activated, and no password in any vault file or output.
- **Not verified by tests:** the real Keychain, Secret Service and Credential Manager, scheduler activation, and notifications on each OS. Only a person runs those, on their own machines: macOS and Linux in the publish gate (LARES-080; macOS in the [stranger rehearsal](stranger-rehearsal.md)), Windows in LARES-081.
