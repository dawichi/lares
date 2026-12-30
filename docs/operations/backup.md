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
  | macOS | `security find-generic-password -s lares-restic -a <account> -w` |
  | Linux | `secret-tool lookup service lares-restic account <account>` |
  | Windows | Encoded PowerShell calling `CredRead` on the generic credential `lares-restic:<account>` |

- **The account** is `lares/<vault>/<target>/<hash>`, where `<hash>` is the first 128 bits of the SHA-256 of the target's repository address as `manifest.yaml` lists it, as 32 hex digits (since v0.6.0). A shorter hash could be made to collide with another repository's, which would replace that password. The password belongs to the repository: two vaults with the same name and the same target name but different repositories have two entries, so setting up one never replaces the other's password. The entry doesn't depend on the vault's folder, so moving the vault keeps it. `init` writes only this entry: it never replaces the older one below, another repository's, or another target's. Running it again for the same repository replaces that entry, after the password just typed has opened the repository.
- **Entries from before v0.6.0** were `lares/<vault>/<target>`, shared by every vault with that name. Lares never writes that entry again, but still reads it: when a target's own entry doesn't open its repository, `run` and `check` try the older one, back up with it if it works and say so. `lares backup init <target>` (the reconnect form, with the password) then stores the password under the target's own entry. The older entry stays in the store: Lares never deletes a password, so remove it yourself once no vault on the machine uses it. If neither entry opens the repository (another vault with the same name may have replaced the older one before v0.6.0), the run fails, changes nothing and names that command.

- **Every Restic run gets a scrubbed environment.** All `RESTIC_*` variables except `RESTIC_CACHE_DIR` are removed, so another Restic setup on the same machine (its repository, password or password file) is never used.
- **`lares backup` refuses a `--password` argument.**

## Test restore

Lares restores the snapshot it just made into a new private temporary folder outside the vault. It compares every file (bytes and executable bit) and symlink with the vault, then deletes the folder.

- **Interrupted checks.** The folder holds a decrypted copy of the vault, so it is also deleted when the check is interrupted by Ctrl+C, a closed terminal or the scheduler stopping the job (`SIGINT`, `SIGHUP`, `SIGTERM`). The signal may reach only `lares backup` (the scheduler or `kill` stopping the job), and Restic would then go on writing the copy after the deletion. So Lares first sends the same signal to that one Restic process, waits up to 5 s for it to end, then sends `SIGKILL` and waits up to 2 s more. Only once it is gone does Lares delete the folder: the restored copy first, the marker last, so a folder that can't be deleted whole keeps its marker. If Restic may still be running, or the deletion fails, the folder and its marker stay and Lares prints a warning naming it; the next check deletes it once nothing writes to it. Either way the signal handlers are removed and the process then ends by that signal, as before. A second signal during this cleanup waits for it (at most about 7 s).
- **Leftovers of a hard stop** (a kill, a crash, a power cut) are removed by the next test restore. Each folder carries a `.lares-restore.json` marker: process ID, host name, vault and time, plus Restic's process ID once it has started. Lares removes a sibling of its new folder only when all of these hold:
  - same name prefix and length (`lares-restore-XXXXXX` in the system temporary folder), and a directory owned by the current user and private to them (`0700`);
  - a marker that is a small regular file of that user (not a symlink) with exactly Lares's fields, each well formed, for this host;
  - neither the check's process ID nor Restic's still runs;
  - the folder holds only the marker and a `restore` directory (not a symlink).

  Removal deletes only the `restore` directory, then the marker, then the empty folder. The check reports every other folder with that name and leaves it in place: one with no marker or an unexpected marker or contents (left before v0.6.0, for example: check it and delete it yourself), one marked by another machine, and one whose Restic process may still be running (the next check tries again). A folder whose check still runs is not reported. Other folders, and files or symlinks with that name, are never looked at.

- **Files changed after the snapshot started** (vault modification time) can't be compared. They are counted and reported, not treated as failures, so a backup made while the user or an agent is working still verifies.
- **A file deleted since the snapshot** is not a failure.
- **A vault that changes while it is being read** never gives a partial list. Once everything has been read, every included folder is listed again (names and types; files are not hashed twice). A file or folder that appeared, disappeared or changed type in between (a Git lock, a turn's temporary index, a renamed or moved note) makes Lares read the whole tree again, up to 5 times. Without this, a file moved from a folder not yet listed into one already listed would be left out unnoticed. Excluded folders don't count. If the tree never reads stable, or a file can't be read for another reason, the verification fails like a mismatch and nothing is recorded as verified. Run `lares backup check` again when nothing is writing to the vault.
- **The verification is not atomic.** The vault is not locked, and the checks above can't see every change. A file rewritten, or replaced by another file of the same name, after it was read is compared as it was read; a symlink retargeted after it was read likewise. Changes that leave every folder's names and types as they were before it is listed again are not seen either, such as a file moved away and back in that time, or two folders that hold the same names swapping places. A verification says the restore matched the vault as it was read, not as it is at any later moment.
- **A mismatch is retried once** with a fresh backup, in case a file was renamed during the run. If the retry also mismatches, the verification fails: it is recorded, and with `--notify` it notifies.

## Status and `doctor`

Each run writes `.lares/state/backup-status.json`. Per target, it records the repository address and Restic's repository ID (from `restic cat config`), and these times:

- the last success and its snapshot;
- the last verified restore;
- the last maintenance;
- the last error, with its step and message.

Commands that overlap (the scheduled run and a manual check) don't overwrite each other: each target's result is merged into the file as it is then, and the later time wins for each value. `.lares/state/backup-status.lock` is held only for that read and write, not while Restic runs, so an interrupted backup doesn't leave it behind in normal use. If it stays held, the command fails, says the result was not recorded and leaves the file as it was; delete the lock once no `lares backup` is running for the vault. An overlapping command that finds the Restic repository locked still records that as its own failure.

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

`lares backup schedule` writes one definition. Each runs the vault's shim with `backup run --notify` daily, and runs a missed run at the next start. `<id>` below is `<vault>-<key>`, where `<key>` is 32 hex digits: the first 128 bits of the SHA-256 of the vault's folder with symlinks resolved (since v0.6.0). Two vaults with the same name get two schedules; two paths to one folder (a symlink, a different spelling of its case on a case-insensitive disk) get one.

| OS | Files | Activation (run by the user) |
|---|---|---|
| macOS | `~/Library/LaunchAgents/lares.backup.<id>.plist` (output to `.lares/state/backup.log`) | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/lares.backup.<id>.plist` |
| Linux | `~/.config/systemd/user/lares-backup-<id>.service` and `.timer` (`Persistent=true`) | `systemctl --user daemon-reload && systemctl --user enable --now lares-backup-<id>.timer` |
| Windows | `%LOCALAPPDATA%\lares\backup-<id>.xml` (UTF-16, `StartWhenAvailable`) | `schtasks /Create /TN "Lares\backup-<id>" /XML "%LOCALAPPDATA%\lares\backup-<id>.xml" /F` |

- **Never another vault's.** Before writing, Lares reads the working directory of any definition already at the path. It rewrites only one that runs this vault's folder. A file that runs another folder, or can't be read, is never replaced: the command fails and writes nothing, and you remove the file yourself if it is unused.
- **Definitions from before v0.6.0** are named after the vault only (`lares.backup.<vault>`, `lares-backup-<vault>`, `Lares\backup-<vault>`). One that runs this vault is updated in place and keeps its name, so the vault never gets two daily jobs; the printed activation command uses that name. One that runs another vault with the same name is left unchanged and named in the output. If both the old and the new definition of this vault exist, the new one is updated and the output prints the command that removes the old one.
- **After moving a vault.** The key follows the folder, so `lares backup schedule` in the new place writes a new definition and the old one stays: its job runs a folder that is gone and fails every day. Lares lists the definitions of the same vault name in the scheduler folder and reports, without changing any: those that run a folder that no longer exists (with the command that removes each), those that run this same vault under another name (it would back up twice a day), and those it can't read. Definitions that run another existing folder (another vault with the same name) are not mentioned, apart from one from before v0.6.0. Deactivate and remove the old ones yourself; Lares never does.
- **Linux:** `WorkingDirectory=` holds the vault path as written, only with `%` written `%%`. systemd removes no quotes in that setting, so the quoted form written before v0.6.0 was not an absolute path and the unit could not start (#11): run `lares backup schedule` again, then the activation command. A vault folder that the setting can't hold (a control character, a backslash, a leading or trailing space) is refused before anything is written. `ExecStart=` and `Environment=` stay quoted; only `ExecStart=` doubles `$`.

The job's PATH holds the folders of Bun and Restic. On failure, the OS notification is sent with `osascript` (macOS), `notify-send` (Linux) or a PowerShell toast (Windows).

## Recovery (J7)

On a new machine (or after a disk loss), with the target's password from your password manager or paper copy. The end-to-end test runs exactly these steps (`bun run e2e:setup`, "recovery:" checks).

1. Install Git, Restic and the Bun version that `.lares/manifest.yaml` pins (`bun:`; check it in the restored file after step 2 if you don't remember it).
2. Restore the latest snapshot. Restic asks for the password:

   ```sh
   restic -r <repository> restore latest --target ~/<vault>
   ```

   Snapshots hold the vault's contents at their root, `.git/` included. Not restored, because backups exclude them: `derived/`, `.lares/state/`, `node_modules/` and desktop build output.
3. Reinstall the vault's dependencies from its lockfile. Check `dashboard.ui` in the restored `.lares/manifest.yaml` and run the matching command.

   With `dashboard.ui: none`, only the CLI and core packages (the unfiltered command would also install the dashboard's):

   ```sh
   cd ~/<vault>/.lares/app && bun install --frozen-lockfile --filter @lares/cli --filter @lares/core
   ```

   With `desktop`, `web`, or no `dashboard.ui` (a vault from before the setting):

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
| Repository locked by another Restic process (two checks at once, another tool) | Run error and notification; `backup.failing` | Wait for the other process to finish and run the command again. Lares doesn't record or show who holds the lock. Lares never removes a lock. If it persists for over 30 minutes and no Restic is running on any machine that uses the repository, `restic -r <repository> unlock` removes stale locks |
| Vault files keep changing while the test restore is compared | Run error and notification; `backup.failing` | Run `lares backup check` again when nothing is writing to the vault |
| Target unreachable | Run error and notification; `backup.failing`, then `backup.stale` | Fix the target; the other targets still provide coverage |
| Repository corruption | Monthly `check` and test restore | Restore from another target; re-initialize the target |
| Lost password | Can't open the repository | That target is unrecoverable. This is why paper copies and several targets exist |
| Scheduler not running | `backup.stale` | Run `lares backup schedule` and activate it again |
| A check was killed during its test restore | The next check removes the marked folder, or names an unmarked one | Delete any folder it names yourself: it may hold a decrypted copy |
| External backup stops running, fails or can't be restored | Not detected: `backup.external` only repeats that Lares can't see it | Check the tool yourself, and test a restore now and then. `lares backup init` switches to backups Lares verifies |

## Verification

- **`bun run test`:**
  - the external mode: parsing, the description rules, the doctor message, switching in each direction and the commands' refusals, in `core/test/backup.test.ts`, `cli/test/backup.test.ts` and `tests/setup.test.ts`; none of them runs Restic or touches a credential store or scheduler for it;
  - unit tests with a fake Restic, a fake credential store and a fake notifier, which check that the password never reaches argv or any environment value;
  - the scheduler definitions and the credential-store and notification commands, as text;
  - vaults with the same name (#10): two vaults share one fake store and one schedule folder, and neither replaces the other's password or definition; the credential hash against SHA-256 for every padding length, and `init` leaving the older, another repository's and another target's entries alone; a symlink to a vault shares its schedule; the old place's definition is reported, not changed (Linux, macOS and Windows file names); a pre-v0.6.0 entry is read and never written, and `init` moves it; pre-v0.6.0 definitions of this vault are updated in place and another vault's are left as they are (macOS, Linux and Windows text);
  - the unquoted systemd `WorkingDirectory=` (#11) and the folders it refuses. `systemd-analyze verify` has not been run on a generated unit yet: that is part of the Linux check by a person (LARES-082);
  - test-restore folders: the marker, the sweep's rules (only marked, dead, this host's folders), and a child process interrupted by each signal.
- **`bun run e2e:setup` (CI, Linux):**
  - the pinned Restic release in a temporary `HOME`, with the repository and its cache in the temporary directory and a throwaway password in a 0600 test store outside the vault;
  - `init`, `run`, then an independent `restic restore` compared with the vault byte for byte;
  - doctor's missing and stale findings, the schedule written but never activated, and no password in any vault file or output.
- **Not verified by tests:** the real Keychain, Secret Service and Credential Manager, scheduler activation, and notifications on each OS. Only a person runs those, on their own machines: macOS and Linux in the publish gate (LARES-080; macOS in the [stranger rehearsal](stranger-rehearsal.md)), Windows in LARES-081.
