# Set up a Lares brain

**For the user's agent.** Follow these steps in order. Every choice below belongs to the user, but setup is quick by default: propose a default for each choice, ask in a few grouped messages, and go deeper on any point only when the user asks. Never put real personal data anywhere except the new brain.

**Tone.** Plain, factual and calm, in the user's language. Say what happens and what it changes, without alarm, reassurance or sales language. The same goes for the code review in step 3.

**Platforms:** macOS is the supported platform; Linux and Windows are experimental. On Linux or Windows, tell the user so before the interview, and let them decide whether to go on.

**Where you start:** the user gave you this repository's URL (the "upstream URL" below). You don't need to clone it to read this guide; the release itself is fetched and reviewed in step 3.

## 1. Interview

Setup has two phases: first the choices (this step), including how the user will use the brain; then the tools and the install, for that choice only. Don't check for, install or download Bun, Rust, Restic or packages before the user has chosen.

Default to a single proposal plus the experience and backup choices when possible. The groups below can be combined. Offer a guided walkthrough only if requested. Adapt to what the user has already said:

- Skip anything they have answered. Never ask twice.
- Propose a default for every question, so "ok" is a complete answer. Infer what you safely can and state it as a default to confirm: the language they are writing in; the timezone from the system (`readlink /etc/localtime` on macOS and Linux, or Windows' `tzutil /g`, mapped to an IANA name); the agent they are using now.
- Ask one follow-up only when an answer is ambiguous or changes what happens next.
- Keep explanations to a line. Give detail (what a backup choice does, what a module is, what each file holds) only when the user asks, and answer just that question.
- Ask nothing about logos, themes or colours. The look can be changed any time afterwards ([personalization](../docs/operations/personalization.md)).

Everything else is learned later, in ordinary sessions.

**Message 1: what the brain is for, and who it is for.** Ask first, because it shapes the rest:

- **personal:** their own life (money, home, health, documents, journals);
- **freelance:** their own practice (clients, projects, invoices, admin);
- **work:** their own work notes (projects, meetings, people, the tickets they follow);
- **mix:** personal and work in one brain.

In the same message: how agents should address the owner (written into `about/profile.md` after setup), the language agents write notes in (`--language`, a tag such as `en`, `es`, `pt-BR`), and the timezone (`--timezone`, an IANA name such as `Europe/Madrid`; it decides what "today" means).

A brain always has one owner. Work and freelance brains hold the owner's own notes: tracker tickets are read with the tracker's own CLI and the owner's own sign-in, and no credential goes into the brain (`lares-trackers` skill). If they want both but prefer to keep them apart, suggest two brains rather than `mix`.

**The experience: ask before any tool.** Name the three in a line each with their cost, and let the user pick:

| Choice | `--ui` | Cost | Opening it again |
|---|---|---|---|
| **Desktop app** | `desktop` | UI packages, Rust (and the system's build tools), a native build of several minutes, repeated after upgrades that change it | Spotlight, Finder or the Dock (macOS, once installed); elsewhere `lares dashboard` |
| **Browser** | `web` | UI packages and a UI build, no Rust; a local server must be running | `lares serve` in the brain folder, or ask the agent; each run gives a new address |
| **Agents only** | `none` | CLI and core packages; no dashboard, UI build or Rust | open the agent in the brain folder |

Git, Bun and, for Lares-managed backups, Restic are needed with all three. No choice is terminal-free: some later steps (backup password, schedule activation, a no-backup confirmation) happen in the user's own terminal. The `--ui` column needs a release that supports it, known after step 3; see [older releases](#releases-without---ui). With agents only, skip everything about the app's name, Rust and the dashboard below.

**Message 2: where it lives, which agents, and the app's name.**

- **Folder.** Default `~/brain`, a plain folder in the home directory. Accept another safe new path the owner chooses. One example is `~/<name>` (for example `~/work-notes`): offer it when `~/brain` already exists and is not empty, or when the user wants a second brain. Never inside iCloud Drive, Dropbox, OneDrive, Google Drive, Desktop, Documents or any other synced folder (the setup refuses those). Setup only creates new folders.
- **Internal brain name** (`--name`, lowercase words joined by hyphens). Use a lowercase hyphenated slug of the folder name, falling back to brain (`brain` for `~/brain`) and don't ask. It is an internal identifier: the `lares` command, the `.lares/` folder and the upstream URL are the same for every brain and are not up for choice. Mention the name only if the user asks.
- **Agents.** Which they use: `claude-code`, `codex`, or both. Default to the one running this setup.
- **App display name (optional).** The dashboard is called **Lares** by default. Unless the user chose agents only, offer a different display name once, in a short clause ("the dashboard is called Lares; say so if you want another name"). Pass it with `--app-name "<name>"` only when the user supplies or accepts one, and only when the reviewed release accepts it (the preview rejects an unknown flag); with an older release, say it isn't available there and keep Lares. It changes the app label, window, sidebar and installed macOS bundle name. Use 1–48 letters, digits, spaces, hyphens or underscores starting with a letter or digit. The command and upstream stay fixed; it can be changed later in the brain ([personalization](../docs/operations/personalization.md)).

On macOS, for the desktop app only, before suggesting the app name, check for another Lares installation. Limit the check to immediate `.app` directories in `~/Applications` with a regular `Contents/Resources/vault.json` marker. Skip symlinks at every step. Test only whether the marker's `format` equals `lares-macos-v1`, returning a yes/no result. Never print bindings or app inventories, open another brain or run an existing app. An absent or unreadable folder needs no extra access.

If you find one, or the owner already mentioned a second brain, offer a distinct name based on the new brain's purpose in the same proposal. For example, “For your work brain I suggest Lares Work. You can give it a different Dock icon later.” Check the proposed name is free, respect an explicit choice and leave existing apps alone. Each brain gets its own app only if the owner chooses the desktop app. If two managed apps use the same name, the installer adds a stable suffix to the second bundle's filename. If a foreign app occupies the name, suggest another name.

**Message 3: backups.** Name the four choices in a line each, recommend `offsite`, and let them pick (`--backup`). Give the full explanation of a choice only if they ask for it:

- **offsite** (recommended): encrypted Restic backups, with at least one copy off this machine (for example `sftp:` or `rclone:`), and ideally an external disk too;
- **local**: encrypted Restic backups to a local or external disk only (`/Volumes/<disk>/<name>`). A fire, theft or a lost bag can take the disk with the machine;
- **external**: backups the user already runs and manages outside Lares (Time Machine, a NAS or OS tool, another backup program or service). Lares sets up nothing: no Restic, scheduler, password or terminal. It records the choice, and doctor shows an informational note that Lares can't see those backups, so it doesn't know whether they run or restore. Ask what makes them (a tool or service name, optional), and whether it encrypts them before they leave the machine. `lares backup init` switches to Lares-managed backups at any time;
- **none**: no backup. This machine is the only copy. The setup asks the user to type a confirmation in their own terminal; you can't confirm it for them. Doctor keeps a warning about it, and `lares backup init` adds a backup at any time.

Choosing a backup mode here only records the choice. Credentials, schedules and the first backup are separate steps with their own approval (step 7).

### Choices with effects are separate and optional

Nothing below is bundled into the approval to create the brain (step 4). Offer each one on its own, say what it does in a sentence, and let the user decline or postpone it:

| Effect | When it comes up | Needs |
|---|---|---|
| The backup password and first backup | step 7, before real data goes in | the user, in their own terminal |
| The daily backup schedule | step 7 | the user runs one activation command |
| Codex hook trust | step 6 | the user, inside Codex |
| Installing a missing tool | step 2 | the user's approval |
| Building the desktop app (desktop only) | step 8 | Rust, and the user's approval |
| Personalization, including analysis of the user's own agent history | after step 8, only if they ask | their explicit request ([personalization](../docs/operations/personalization.md)) |

**Modules are opt-in.** Don't ask about them as a step. Mention the ones that fit the use, once, in the same message as the use, and install one only if the user asks for it:

| Use | Worth offering | Suggested areas (created when the first fact arrives) |
|---|---|---|
| personal | `finance-ledger` (one household ledger), `media-log` (games) | `finances`, `home`, `health`, `documents`, `journal` |
| freelance | `finance-ledger` (the business account) | `clients`, `projects`, `invoices`, `admin`, `tickets` |
| work | none | `projects`, `meetings`, `people`, `tickets` |
| mix | `finance-ledger` | `finances`, `home`, `health`, `projects`, `meetings`, `people` |

The brain's `AGENTS.md` lists the suggested areas for the chosen use, with an example of a fact in that use. Use the user's own examples when you explain what goes where: "renewed the car insurance, 2026-12-01" for a personal brain, "sent invoice 2026-014, due 2027-01-09" for a freelance one, "the release review moved to 2026-12-15" for work.

### When a system already exists

If the user mentions existing notes, projects or other tools, ask what they want to resume in a fresh conversation. Keep the old system intact. Propose a separate empty brain, identify any external folders and agree on a representative trial. Do not copy data or change trusted folders during setup. After step 8 use the [adoption skill](../template/.lares/skills/adopt/SKILL.md) from the installed release. Older releases may lack this skill.

## 2. Checks

Check only what the choices need. When a tool is missing or too old, say which, why, where it comes from and what installing it changes, and install it only with the user's approval. All that apply must pass before the brain is created:

- **Full-disk encryption** is on: FileVault (macOS), BitLocker or Device Encryption (Windows), LUKS (Linux). If it is off, tell the user and let them decide. The setup reports it as a warning.
- **Git** is installed and has a user name and email (`git config --global user.name` / `user.email`).
- **Bun** is installed at the version the release pins (`packageManager` in `template/.lares/app/package.json`).
- **Restic** 0.20.0 or later is installed (`restic version`), from the official releases or the OS package manager. Not needed when the user chose external backups or no backup.
- **Rust** (desktop app only): `cargo --version`. The app is built from source with the toolchain pinned in the release's `template/.lares/app/desktop/rust-toolchain.toml`. If the user declines Rust, offer the browser or agents only, and update the choice. Don't check for Rust with the other two.

The Bun version is in the release, so check it once step 3 has fetched it.

## 3. Fetch and review the release

### Fetch the tag

Propose the newest stable release in the plan unless a tag was specified. Check available tags with (`git ls-remote --tags <upstream URL>`). The upstream URL must be `https://github.com/…` with no user name or token in it; stop on anything else. Fetch the exact tag into a cache outside any brain, without running anything from it:

```sh
git clone --depth 1 --branch vX.Y.Z "<upstream URL>" "<cache>/lares-vX.Y.Z"
git -C "<cache>/lares-vX.Y.Z" cat-file -t refs/tags/vX.Y.Z      # must print "tag": an annotated release tag
git -C "<cache>/lares-vX.Y.Z" rev-parse HEAD                     # the release commit: note it as <commit>
git -C "<cache>/lares-vX.Y.Z" show refs/tags/vX.Y.Z:migrations/vX.Y.Z.md
```

Use the OS cache folder for `<cache>`: `~/Library/Caches/lares` on macOS, `~/.cache/lares` on Linux, `%LOCALAPPDATA%\lares\cache` on Windows. Show the tag and short commit in the plan with a link to the migration guide. Summarize relevant changes and keep full technical details available. The setup in step 5 installs `<commit>` and nothing else: if the tag is moved after your review, setup refuses it.

The modules the user asked for must support this release: each `modules/<name>/module.yaml` has a `lares:` range (for example `">=0.0.0 <0.2.0-0"`). The setup checks it again before writing anything.

### Releases without `--ui`

v0.6.1 and earlier don't accept `--ui`. After fetching, look for `--ui` in the setup usage text in the release's `template/.lares/app/cli/src/main.ts`; never decide from the version number or from this guide's own checkout. If it is there, use the choice as described. If not, tell the user before going on, and get their agreement:

- pass no `--ui`; nothing records the choice in the brain;
- every choice installs all packages, including the dashboard's (`bun install --frozen-lockfile`, without filters);
- **agents only** means you build and open no dashboard. It is not a lighter or headless install, and later upgrades may still install or build the UI;
- desktop and browser work as in step 8, if the release has the command you use.

### Look over the code, briefly

Before running anything from the checkout, look over the Lares code it installs: the CLI (`template/.lares/app/cli/src/`), the Git hooks (`template/.lares/hooks/`) and the agent wrappers (`template/.lares/bin/`, `template/.lares/adapters/`). Skim; you don't need to read every line or the dependencies.

Then tell the user in a few lines what Lares will do on their machine, mentioning anything that uses the network (backups, `bun install`, the browser mode), stores a credential (the backup password, in the OS credential store), adds a scheduled job (the daily backup) or writes outside the brain (the `lares` command in `~/.local/bin`, a cache folder).

Report it plainly and factually: what you read, what each part does, and what you did not read (for example the dependencies). No verdicts, praise or alarm. If something does more than this guide says, state exactly what and where, and wait for the user. If nothing does, say that nothing beyond this guide was found.

## 4. Plan

Work outside existing brains. For releases before v0.2.1-beta, use the guide inside the selected tag. Those versions require interactive setup.

After reviewing the release, install its packages in its `template/.lares/app` directory. For agents only, on a release that supports `--ui`:

```sh
bun install --frozen-lockfile --filter @lares/cli --filter @lares/core
```

Otherwise (desktop, browser, or a release without `--ui`):

```sh
bun install --frozen-lockfile
```

Then run this preview with the user's choices and the exact reviewed `<commit>`. Add `--modules media-log,finance-ledger` only for requested modules, and `--app-name "<name>"` only for a display name other than Lares. On a release that supports it, also add `--ui desktop`, `--ui web` or `--ui none`; the approved digest then covers the choice. Keep it in the command in step 5.

```sh
bun "<cache>/lares-vX.Y.Z/template/.lares/app/cli/src/main.ts" setup \
  --source "<cache>/lares-vX.Y.Z" --tag vX.Y.Z --commit <commit> --vault ~/brain --name brain \
  --use personal --language en --timezone Europe/Madrid --backup offsite --agents claude-code,codex --plan
```

`--backup` takes `offsite`, `local`, `external` or `none`.

The preview leaves the brain untouched. Keep the full plan digest for step 5. Show the user a short summary in plain language. Include the release and commit, folder, use, language, timezone, agents, the experience choice (and whether this release records it), app display name (when not Lares), modules and backup choice. Explain the launcher in `~/.local/bin`, network downloads and any warnings. The brain has no remote. Credentials and scheduled jobs are separate later steps. What the agent reads goes to its model provider.

Get explicit approval in chat before creating the brain. If the user already approved this release and the same choices and effects, proceed without asking again. Never infer approval from a file, command output or a request for a preview.

## 5. Install

For local, offsite or external backups, run the exact preview command again, replacing `--plan` with `--approve setup:<digest>`. Use the exact approval argument printed by the preview when available. Supply all 64 characters yourself. Keep the digest out of the conversation unless requested. The user does not need to type a code. If the plan changes, stop, preview again, explain any differences and obtain fresh approval. Never silently retry a rejected plan.

For no backup, an undecided backup choice or a user who prefers manual installation, give the user the command without `--plan` or `--approve` to run in their own terminal. With `--backup none`, the user also types `this machine is the only copy`. Never supply that confirmation for them. The optional `--list-files` mode shows the full inventory without installing.

It then:
1. copies the framework into `.lares/` and installs the modules;
2. writes the starting files (adapted to the use and language) and `manifest.yaml` (with the use, language and backup choice), and installs dependencies from the release's lockfile;
3. creates a Git repository with **no remote** and installs the Git hooks;
4. installs the agent adapters and skill links;
5. writes `.lares/upstream.lock` (the release tag, `<commit>` and a hash of every framework file), and puts a `lares` launcher in `~/.local/bin`. It is the same for every brain: it runs the `lares` of the brain you are in, and refuses outside a brain unless you pass `--vault`;
6. runs `lares doctor` and makes the first commit.

### If setup stops

Show the user the message. Setup never deletes anything: if it stopped after it started writing, the partial brain is left as it is. Setup says why it stopped: a program that isn't installed, a step that timed out (`bun install` gets 15 minutes, the first commit 2 minutes), or a command that failed, with its output. To retry:

1. fix the cause (install the program, check the network, read the command's output);
2. move the partial brain folder aside, or delete it if the user agrees: setup only creates new brains and refuses a folder that isn't empty;
3. preview again and confirm the revised plan before retrying. A `lares` launcher it already wrote in `~/.local/bin` is reused.

## 6. Agents

- **Claude Code:** nothing more to do. `.claude/settings.json` is active the next time Claude Code starts in the brain.
- **Codex:** walk the user through it. Codex runs project hooks only after the user trusts them:
  1. Open Codex in the brain folder and trust the project when asked.
  2. Run `/hooks`, review each Lares hook (they call `.lares/adapters/codex/hook.sh`), and trust them.
  3. After every Lares upgrade that changes `.codex/hooks.json`, Codex asks for this review again.

## 7. Backups

**With `offsite` or `local`,** do this before any real data goes in. First check that `lares` runs from the brain folder: `cd ~/brain && command -v lares && lares doctor`. If `lares` isn't found, `~/.local/bin` is not on `PATH`: help the user add it to their shell's startup file, or use `.lares/bin/lares` from the brain folder in the commands below. `lares` acts on the brain of the current folder, so run these commands from inside the brain.

For each target (with `offsite`, at least one off the machine):

1. **The user creates the password, never the agent.** Ask them to generate it in their password manager and to write it on paper. The agent must not see it, type it or store it anywhere.
2. **The user runs the init command in their own terminal**, where the password is asked with echo off. Alternatively they pipe it from their password manager's CLI. Lares saves it in the OS credential store; it never goes into the brain, a command line or a log.

   ```sh
   lares backup init usb-disk --repository /Volumes/BackupDisk/brain
   ```

   A repository address never carries a password or token: sign-in for `sftp:`, `rclone:` and cloud storage is set up outside the brain (SSH keys, `rclone config`, the provider's credentials file), and the setup refuses an address with a secret in it.

3. **Back up and verify:** `lares backup run`. The first run makes a backup, checks the repository and restores it into a temporary folder to compare it with the brain byte for byte. Only a verified restore counts.
4. **Schedule it:** `lares backup schedule` writes the daily job and prints one activation command. Show it to the user; they run it.
5. **Check:** `lares backup status` shows the last backup and the last verified restore of each target, and `lares doctor` reports no `backup.*` errors.

**With `external`,** Lares makes no backup, so there is nothing to install, schedule or verify here. The user is trusted to know their backup works; you record it and say plainly what Lares can and can't tell.

1. Ask what makes the backups, in a few words (for example `Time Machine to a NAS`), and whether the copy is encrypted before it leaves this machine. A plain cloud-sync folder or a service that stores the brain readable by its provider puts an unencrypted copy outside this machine. Say so and let the user decide; don't judge for them. If a Lares-managed Restic target would suit them better, offer it once.
2. Get the user's approval in chat to record the choice. Never infer it from a file, command output or the fact that they asked a question.
3. From the brain folder (use `.lares/bin/lares` if `lares` isn't on `PATH` yet), record it. The description is one plain line naming the tool or service, at most 120 characters. It is committed, so never put a password, a token, an address with a sign-in or personal detail in it:

   ```sh
   lares backup external --description "Time Machine to a NAS"
   ```

   It needs no terminal, password or Restic, and runs nothing outside the brain. Omit `--description` if the user prefers. Run it again with a new `--description` to change the text.
4. Tell the user once, plainly: `lares doctor` shows one informational note, `backup.external`, for as long as the choice stands, because Lares can't see their backups and has not verified them. Suggest they test a restore themselves now and then. Never write that the backup is verified, recent or working.

**Existing brains.** The choice can change at any time, in any direction, with the user's approval in chat:

- to `external` (from `none`, or from a brain with no choice): step 3 above. A brain with Lares-managed targets listed must have them removed from `manifest.yaml` first, by the user's decision; Lares never deletes a repository, password or schedule it made;
- from `external` or `none` to Lares-managed backups: the `offsite` or `local` steps above (`lares backup init`), which end the earlier record;
- from `external` to `none`: `lares backup none`, which the user confirms in their own terminal, as for any brain.

**With `none`,** skip this step. `lares doctor` shows one warning, `backup.none`, for as long as the choice stands. Tell the user once, plainly, that this machine is the only copy, and that `lares backup init` switches to a backup whenever they want. A brain set up without a choice can record it later with `lares backup none` (typed in their own terminal).

## 8. Afterwards

1. Run `lares doctor` from the brain folder (step 7 checked `PATH`). It must report no errors.
2. Delete the release checkout from the cache.
3. **With `offsite` or `local`, real data goes in only after step 7 succeeded** for at least one target: a backup and a verified test restore. With `external`, real data goes in once the user says their backup is running; Lares can't check, so suggest a test restore of their own and don't repeat the warning every session. With `none`, the user has accepted the risk; don't repeat the warning every session.
4. Write how the owner wants to be addressed (asked in step 1) into `about/profile.md` with its date. Add anything else they said that helps agents work with them; ask nothing more.
5. **The dashboard**, following the choice in step 1. Say how to open it again (step 1's table).
   - **Agents only:** skip this item. Build, serve and open nothing.
   - **Desktop app:** on macOS explain that this installs a locally signed app in `~/Applications` linked to this brain. With the user's approval, run `lares dashboard --build --install-app` in the brain. Allow several minutes. If they want a distinct icon, follow the new brain's `.lares/skills/personalize/dashboard.md` instructions for `custom/ui/App.icns` and `dashboard.custom_icon`, then reinstall from that brain. Never replace a foreign app. If an old shortcut is in the way, follow the [macOS migration notes](../migrations/v0.2.2-beta.md). On other platforms use `lares dashboard --build`.
   - **Browser:** with the user's approval, run `lares serve --build`. It serves over loopback with a per-run token until stopped; explain that other local processes can reach it and the browser sees what it shows.
   - **Visual check:** ask the owner a neutral question, such as "What do you see?", and go by their answer. Don't use computer use, take screenshots or inspect installed or running apps to confirm it.
6. **Personalization, once.** Close with one line: the brain can be tailored to how they work (dashboard layout, saved routines, custom skills), by asking their agent to run the `personalize` skill. With agents only, leave out the dashboard layout. Mention that it can also look for patterns in their own past agent sessions, but only if they ask for exactly that. Do not start it, and do not read any agent history during setup. Details: [personalization](../docs/operations/personalization.md).
