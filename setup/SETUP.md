# Set up a Lares vault

**For the user's agent.** Follow these steps in order. Ask, don't assume: every choice below belongs to the user. Never put real personal data anywhere except the new vault.

## 1. Interview

Ask the user, one topic at a time, and wait for each answer:

1. **Vault name and location.** Suggest `~/brain`, `~/vault` or `~/<name>`: a plain folder in the home directory. Not inside iCloud Drive, Dropbox, OneDrive, Google Drive, Desktop, Documents or any other synced folder (the setup refuses those).
2. **Timezone.** It decides what "today" means. Use an IANA name such as `Europe/Madrid`.
3. **Agents.** Which they use: `claude-code`, `codex`, or both.
4. **Modules.** What to track first. Available: `media-log` (games owned or played). More modules can be added later.
5. **Backups.** Where encrypted backups should go: at least one target, for example an external disk (`/Volumes/<disk>/<name>`), and ideally a second one off the machine (any Restic backend, such as `sftp:` or `rclone:`). Backups are configured right after setup, before any real data goes in.

## 2. Plan

Show the user what will happen, and wait for a yes:

- the vault folder that will be created, and the release tag that will be installed;
- the modules and agents chosen;
- **data never leaves the machine except through encrypted backups.** The vault has no Git remote and is never pushed;
- **what the agent reads goes to its model provider**, under that provider's terms. Sensitive areas can be kept out of agent tasks.

## 3. Checks

All of these must pass before anything is installed:

- **Full-disk encryption** is on: FileVault (macOS), BitLocker or Device Encryption (Windows), LUKS (Linux). If it is off, tell the user and let them decide. The setup reports it as a warning.
- **Git** is installed and has a user name and email (`git config --global user.name` / `user.email`).
- **Bun** is installed at the version the release pins (`packageManager` in `template/.lares/app/package.json`).
- **Restic** 0.20.0 or later is installed (`restic version`), from the official releases or the OS package manager.

## 4. Fetch the release

Get the maintainer's allowed-signers file from the release channel. Independently check the key fingerprints against the README, the landing page and the maintainer's GitHub signing keys. The allowed-signers file contains a principal followed by a public SSH key per line. Use `ssh-keygen -lf` on each public key to show its SHA-256 fingerprint.

Fetch the exact tag into a cache outside any vault. Verify the tag using the independently checked file before checking it out or running release code:

```sh
git clone --no-checkout --depth 1 --branch vX.Y.Z https://github.com/<upstream>/lares.git "<cache>/lares-vX.Y.Z"
git -C "<cache>/lares-vX.Y.Z" -c gpg.format=ssh -c gpg.ssh.allowedSignersFile="<absolute-signers-path>" verify-tag refs/tags/vX.Y.Z
git -C "<cache>/lares-vX.Y.Z" ls-tree -r --long refs/tags/vX.Y.Z -- template modules
git -C "<cache>/lares-vX.Y.Z" show refs/tags/vX.Y.Z:migrations/vX.Y.Z.md
```

Show the user the release inventory, dependency lockfiles, hooks and migration guide before bootstrapping the verified CLI. Have the user confirm in their terminal. Then check out the verified tag and run `bun install --frozen-lockfile` from the release's `template/.lares/app`. The setup command independently checks the tag and renders the vault-specific plan for terminal confirmation.

Use the OS cache folder for `<cache>`: `~/Library/Caches/lares` on macOS, `~/.cache/lares` on Linux, `%LOCALAPPDATA%\lares\cache` on Windows.

## 5. Install

Run the setup from the release checkout. It checks everything again before writing anything, and it only ever creates a new folder:

```sh
bun "<cache>/lares-vX.Y.Z/template/.lares/app/cli/src/main.ts" setup \
  --source "<cache>/lares-vX.Y.Z" --tag vX.Y.Z --signers "<absolute-signers-path>" --vault ~/brain --name brain --timezone Europe/Madrid \
  --modules media-log --agents claude-code,codex
```

It then:
1. copies the framework into `.lares/` and installs the modules;
2. writes the starting files and `manifest.yaml`, and installs dependencies from the release's lockfile;
3. creates a Git repository with **no remote** and installs the Git hooks;
4. installs the agent adapters and skill links;
5. writes `.lares/upstream.lock`, and puts a `lares` command in `~/.local/bin`;
6. runs `lares doctor` and makes the first commit.

If it stops, show the user the message. It never deletes anything: a partially created vault is left as it is.

## 6. Agents

- **Claude Code:** nothing more to do. `.claude/settings.json` is active the next time Claude Code starts in the vault.
- **Codex:** walk the user through it. Codex runs project hooks only after the user trusts them:
  1. Open Codex in the vault folder and trust the project when asked.
  2. Run `/hooks`, review each Lares hook (they call `.lares/adapters/codex/hook.sh`), and trust them.
  3. After every Lares upgrade that changes `.codex/hooks.json`, Codex asks for this review again.

## 7. Backups

Do this before any real data goes in. For each target:

1. **The user creates the password, never the agent.** Ask them to generate it in their password manager and to write it on paper. The agent must not see it, type it or store it anywhere.
2. **The user runs the init command in their own terminal**, where the password is asked with echo off. Alternatively they pipe it from their password manager's CLI. Lares saves it in the OS credential store; it never goes into the vault, a command line or a log.

   ```sh
   lares backup init usb-disk --repository /Volumes/BackupDisk/brain
   ```

3. **Back up and verify:** `lares backup run`. The first run makes a backup, checks the repository and restores it into a temporary folder to compare it with the vault byte for byte. Only a verified restore counts.
4. **Schedule it:** `lares backup schedule` writes the daily job and prints one activation command. Show it to the user; they run it.
5. **Check:** `lares backup status` shows the last backup and the last verified restore of each target, and `lares doctor` reports no `backup.*` errors.

## 8. Afterwards

1. Make sure `~/.local/bin` is on `PATH`, then run `lares doctor` from the vault. It must report no errors.
2. Delete the release checkout from the cache.
3. **Real data goes in only after step 7 succeeded** for at least one target: a backup and a verified test restore.
