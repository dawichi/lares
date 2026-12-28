# Platform Safety Checks (Q-013)

**Status:** Rule set proposed by the implementer for [Q-013](../questions.md) and implemented in LARES-010 (`core/src/safety/`, `cli/src/safety.ts`). The fixtures in [`fixtures/platform/`](../../fixtures/platform/) are the executable form of this document. A change to a rule starts with a fixture.

`lares doctor` enforces [ADR 0004](../decisions/0004-data-never-leaves-unencrypted.md) and [ADR 0009](../decisions/0009-agent-agnostic-hooks-and-git-floor.md) with these checks. They are **accident protection**: they catch a misconfigured machine, not an attacker (see the [threat model](threat-model.md)).

## Design

- **Pure classifiers in core** (`core/src/safety/`) turn recorded probe output into findings. They hold every rule and are unit-tested on Linux with recorded macOS, Linux and Windows outputs.
- **Probes at the CLI edge** run `git`, `fdesetup`, `findmnt`, `lsblk`, `zfs` or PowerShell and read marker files. A probe that fails, is missing or times out (5 s) produces *unknown*, never *safe*.
- **Unknown is a warning, never silence.** Each finding says what to check by hand.

## Findings

| Code | Severity | When |
|---|---|---|
| `safety.git-unavailable` | error | `git` cannot be run |
| `safety.not-git-root` | error | The vault is not the root of its own Git work tree (no repository, or a folder inside another one) |
| `safety.git-remote` | error | Any `remote.*` key exists in the repository config |
| `safety.hooks-not-installed` | error | `core.hooksPath` is not `.lares/hooks`, or `pre-commit` or `pre-push` is missing there (or not executable on POSIX) |
| `safety.bun-version` | error | The running Bun differs from `bun:` in `manifest.yaml` (skipped when the manifest is missing or invalid; the contract check reports that) |
| `safety.source-modified` | error | A committed file under `sources/` (outside `_drop/`) was modified, deleted, renamed or changed type, in history or in the working tree. A new file there, such as one filed with `lares file` (v0.6.1), is an addition and raises nothing |
| `safety.synced-folder` | error | The vault is inside a recognized cloud-synced folder or on a network filesystem |
| `safety.sync-unknown` | warning | A location that may be synced but can't be confirmed (see the limits) |
| `safety.fde-off` | warning | Full-disk encryption is reported off, suspended or not yet active |
| `safety.fde-unknown` | warning | Full-disk encryption status can't be determined |
| `safety.os-unsupported` | warning | The operating system no longer receives vendor security updates (same class as `fde-off`) |

`doctor` exits 1 on any error. `--only contract` and `--only safety` run one part. CI runs `--only contract` on `demo-vault/`, which is a folder in this repository and not its own Git work tree.

## Synced-folder signatures

The vault path is resolved with `realpath` first, so a symlink into a synced folder is caught. Rules are checked on the vault folder and every ancestor.

| Provider | Signature | Platforms |
|---|---|---|
| iCloud Drive | Path under `~/Library/Mobile Documents/` | macOS |
| iCloud Desktop & Documents | Path under `~/Desktop` or `~/Documents`, and **either** signal reports sync for that folder: the iCloud Drive root (`~/Library/Mobile Documents/com~apple~CloudDocs/`) has a `Desktop` or `Documents` entry, or Finder's flag (`defaults read com.apple.finder FXICloudDriveDesktop` / `FXICloudDriveDocuments`) is `1`. If the root can't be read and Finder doesn't report `0`: `sync-unknown`. Both are read only when the vault is under `~/Desktop` or `~/Documents` | macOS |
| File Provider clients (Dropbox, Google Drive, OneDrive, Box, …) | Path under `~/Library/CloudStorage/` | macOS |
| OneDrive (including Known Folder Move) | Path under the folder in `OneDrive`, `OneDriveConsumer` or `OneDriveCommercial` | Windows |
| Dropbox | An ancestor contains `.dropbox` or `.dropbox.cache`, or the path is under a folder listed in `~/.dropbox/info.json` | all |
| Syncthing | An ancestor contains `.stfolder` | all |
| Nextcloud / ownCloud | An ancestor contains `.sync_<hex>.db`, `._sync_<hex>.db`, `.csync_journal.db` or `.owncloudsync.log` | all |
| Resilio Sync | An ancestor contains `.sync/ID` | all |
| MEGA | An ancestor contains `.megaignore` | all |
| Google Drive (stream mode, older clients) | Path under `/Volumes/GoogleDrive` or `/Volumes/Google Drive` | macOS |
| Google Drive (stream mode) | The vault's volume label is `Google Drive` (PowerShell `Get-Volume`) | Windows |
| Synced or network mounts | The mount containing the vault has file system type `fuse.rclone`, `fuse.gvfsd-fuse`, `fuse.onedriver`, `fuse.google-drive-ocamlfuse`, `fuse.pcloud`, `fuse.sshfs`, `nfs`, `nfs4`, `cifs`, `smb3`, `smbfs`, `9p`, `davfs` or `fuse.davfs` | Linux |
| Other FUSE mounts | Any other `fuse.*` type, except the local encrypted overlays `fuse.gocryptfs` and `fuse.encfs`: `sync-unknown` | Linux |

## Full-disk encryption

| Platform | Probe | On | Off (`fde-off`) | Unknown (`fde-unknown`) |
|---|---|---|---|---|
| macOS | `fdesetup status` (no admin rights needed) | `FileVault is On.`, including `Encryption in progress` | `FileVault is Off.` (also "will be enabled after the next restart"), `Decryption in progress` | Anything else, or the probe fails |
| Linux | `findmnt -n -r -o SOURCE,FSTYPE,TARGET -T <vault>` (also used for the mount rules above), then `lsblk -s -n -r -o NAME,TYPE <source>` | Any device in the chain has type `crypt` (LUKS/dm-crypt, including under LVM); file system `ecryptfs`, `fuse.gocryptfs` or `fuse.encfs`; ZFS with `zfs get -H -o value encryption` other than `off` | A chain of only `disk`/`part`/`lvm`/`raid*`/`md` devices with no `crypt` | Source not a block device (`overlay`, `tmpfs`, containers), tools missing |
| Windows | PowerShell: Shell `System.Volume.BitLockerProtection` of the vault's drive (no admin rights needed) | `1` (on), `3` (encrypting), `6` (on, locked) | `2` (off), `4` (decrypting), `5` (suspended), `8` (Device Encryption waiting for activation) | Anything else, or the probe fails |

## Operating system support

`core/src/safety/os-support.ts` holds a table of vendor end-of-support dates (as of 2026-12-07, from the vendors' lifecycles as collected by endoflife.date). It compares them with today's date, so a version becomes unsupported on its end date without a Lares update. The table is refreshed with each release.

| Platform | Probe | Rule |
|---|---|---|
| macOS | `sw_vers -productVersion` | The major version's end date. Apple publishes none; the date is the release of the third newer major. 10.x is unsupported; a major newer than the table is unknown |
| Windows | PowerShell: `CurrentBuild` and `EditionID` from `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion` | End of servicing by build and edition: Home/Pro, Enterprise/Education, LTSC (`EnterpriseS`, `IoTEnterpriseS`). Windows 10 22H2 ended 2025-10-14; paid Extended Security Updates are not detected |
| Linux | `/etc/os-release` (`ID`, `VERSION_ID`) | Ubuntu: standard support (not Ubuntu Pro ESM). Debian: including Debian LTS. Fedora: release end of life |

An unknown version (newer than the table, or another distribution such as Arch or openSUSE) gives **no finding**: unlike FDE, an unknown OS lifecycle says nothing about the vault's safety, and a rolling release has no end date.

**Supported** (should work) and **verified** (tested) versions are different lists. Q-014 defines the supported build targets, some of which are already past vendor support (macOS 13, Windows 10): Lares runs there, and `doctor` warns. The README states the support level of each OS (macOS supported; Linux and Windows experimental); what is verified is tracked in LARES-080 and LARES-081.

## Known limits (Q-013)

- **Windows is not exercised in CI** while the repository is private (LARES-090). The BitLocker value mapping and the OneDrive rules are tested only against recorded outputs. They must be verified on a real Windows 11 Home and Pro machine before the publish gate.
- **Windows Home without Device Encryption** has no FDE. The result is `fde-off` (value `2`) or `fde-unknown`; both are warnings, as decided.
- **Linux `fscrypt` and other per-directory encryption** on an unencrypted block device reports `fde-off`. Users with that setup can read the warning and decide; LUKS is the recommended setup.
- **iCloud Desktop & Documents** was verified read-only on macOS 15.5 (2026-12-07) with iCloud Drive **on** and Desktop & Documents **off**:
  - the iCloud Drive root existed with no `Desktop` or `Documents` entry;
  - Finder reported `FXICloudDriveEnabled = 1`, `FXICloudDriveDesktop = 0` and `FXICloudDriveDocuments = 0`;
  - `doctor`'s probe for vaults under `~/Desktop` and `~/Documents` reported no sync, which is correct. The fixture "D&D off by both signals" records this state.

  The **on** state was not observed, because that needs changing a system setting. Both signals are kept, and either one reporting sync fails the check, so one wrong signal can't hide sync. The Finder keys are undocumented preferences and may change between macOS versions. Verify the "on" state on a Mac with the feature enabled before the publish gate. Reading the iCloud Drive root can be blocked by macOS privacy controls; then Finder's flag decides, or the result is `sync-unknown`.
- **Not detected:** Google Drive in mirror mode on Windows and Linux, Insync, and sync clients with no marker file or mount type. The setup guide tells users to keep the vault out of every synced folder. `doctor` is a safety net, not the only control.
- **Marker files can be renamed** (for example Syncthing's marker name is configurable). Non-default setups are not detected.
