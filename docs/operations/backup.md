# Backup and Recovery

**Status:** Decided policy ([0004](../decisions/0004-data-never-leaves-unencrypted.md)). The mechanics are proposed design and not implemented.

## Policy

- Backups use **Restic** to every configured target (any number, for example a local disk and one or more cloud storages reached through a synced folder or rclone). This includes the local copy: no unencrypted copy exists anywhere.
- The vault itself is never inside a synced folder. A Restic repository may be, because it holds only ciphertext.
- Each target's password lives in a **password manager and on paper**, never in the same account that hosts that backup.
- Excluded from backups: `node_modules/`, build output (`dist/`, `target/`), `derived/`, `.lares/state/`. Included: everything else, including `.git/`.

## Mechanics (proposed)

- `.lares/backup/` contains the `lares backup` wrapper configuration, an exclude file, and scheduler templates: launchd (macOS), a systemd user timer (Linux) and Task Scheduler (Windows). `/setup` installs them with an install script.
- **Unattended password access:** `RESTIC_PASSWORD_COMMAND` reads from the OS credential store (macOS Keychain, Secret Service, Windows Credential Manager). This is local device storage, not a backup account (Decided).
- Schedule: daily `backup`, monthly `forget --prune` with a documented retention policy (proposed: 7 daily, 8 weekly, 24 monthly) and monthly `check --read-data-subset=5%`.
- Every run writes `.lares/state/backup-status.json` (per target: last success, last error). `lares doctor` reads it, **without network or passwords**, and warns or fails on stale backups (proposed thresholds: warn > 3 days, fail > 14 days).
- On failure, an OS notification (osascript, notify-send, PowerShell toast).

## Recovery (J7)

1. Install Restic and Git on the new machine.
2. `restic -r <target> restore latest --target ~/<vault>` using the paper or password-manager password.
3. Run `/setup --restore`: reinstall Bun at the pinned version, `bun install --frozen-lockfile`, rebuild the app, reinstall hooks, schedulers and adapters, then `lares doctor`.

`/setup` runs a **test restore** to a temporary directory and compares it with the source before declaring setup complete (DATA-007, OPS-009).

## Failure modes

| Failure | Detection | Response |
|---|---|---|
| Target unreachable | Run error and notification; `doctor` staleness | Fix the target; the other targets still provide coverage |
| Repository corruption | Monthly `check` | Restore from another target; re-initialize the target |
| Lost password | Can't open the repository | That target is unrecoverable. This is why paper copies and several targets exist |
| Scheduler not running | `doctor` staleness | Reinstall via `/setup` |
