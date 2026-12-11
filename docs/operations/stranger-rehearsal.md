# Stranger rehearsal: `/setup` from nothing

**Status:** Checklist for the maintainer (LARES-066; unsigned releases and the agent's pre-install review since LARES-067). Part of the publish gate: "a stranger can complete `/setup`" (LARES-080). Not run yet.

The question this answers: can someone who has never seen Lares, with only this repository's URL and Claude Code or Codex, end up with a working, backed-up vault on a Mac, without help from the maintainer? The maintainer plays the stranger, twice (once with Claude Code, once with Codex), each time in a **new macOS user account**, so nothing from the maintainer's own setup (Bun, Git identity, agent sign-ins, Restic, Rust, shell config) leaks in.

Agents don't run this rehearsal. It needs a real Mac, a new user account, real agent sign-ins and a real Keychain, which the agent safety rules forbid ([`../AGENTS.md`](../AGENTS.md), rule 5).

## Two passes

| Pass | When | Repository URL | Release |
|---|---|---|---|
| **A. Pre-public** | Before switching the repository to public | A local copy in `/Users/Shared/lares-rehearsal/lares.git`, served on loopback (`git://127.0.0.1/lares.git`) | A throwaway annotated tag `v0.0.1`, in that copy only |
| **B. Post-switch** | Right after switching to public, before announcing it | The real GitHub URL (HTTPS) | The `v0.1.0-beta` annotated tag |

Pass A finds most gaps while nothing is public. Pass B is the true stranger path (the README on GitHub, HTTPS to github.com, the real tag). Releases are not signed ([ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)): in both passes the trust step to watch is the agent's review of Lares's code before it installs anything. If pass B fails badly, the repository can go back to private while it is fixed.

## Before you start (maintainer's own account)

1. **Create the test users.** System Settings → Users & Groups → Add User: a **Standard** account, for example `rehearsal-claude`; a second one, `rehearsal-codex`, for the Codex run. Don't sign them in to an Apple Account (no iCloud).
2. **Pass A only: prepare the local upstream.** From the Lares checkout, in Bash or Zsh:

   ```sh
   R=/Users/Shared/lares-rehearsal
   mkdir -p "$R"
   git clone -q --bare --no-tags . "$R/lares.git"
   git clone -q "$R/lares.git" "$R/work"
   printf '%s\n' '# v0.0.1 (rehearsal)' 'A local rehearsal release. Verify the vault with lares doctor.' > "$R/work/migrations/v0.0.1.md"
   git -C "$R/work" add migrations/v0.0.1.md
   git -C "$R/work" -c user.name="Lares rehearsal" -c user.email=rehearsal@example.invalid commit -qm "Rehearsal release"
   git -C "$R/work" -c user.name="Lares rehearsal" -c user.email=rehearsal@example.invalid \
     tag -a -m "Rehearsal release" v0.0.1
   git -C "$R/work" push -q origin HEAD v0.0.1
   git -C "$R/work" rev-parse v0.0.1^{commit} | tee "$R/RELEASE-COMMIT.txt"
   chmod -R a+rX "$R"
   ```

   The tag is an ordinary annotated tag, like a real release, and exists only in this folder. Keep `RELEASE-COMMIT.txt` on your side: during the run, the commit the agent notes in step 4 and passes to `--commit` must be this one.

   During the run, serve the copy read-only on loopback from your own terminal (stop it with Ctrl-C afterwards). A `file://` clone would fail for the test user, because Git refuses a repository owned by another account (`safe.directory`):

   ```sh
   git daemon --base-path=/Users/Shared/lares-rehearsal --export-all --listen=127.0.0.1 --reuseaddr
   ```
3. **A backup target.** An external disk or a USB stick you can erase, or a folder such as `/Users/Shared/lares-rehearsal/backup` (counts as `local`). Never an existing Restic repository.
4. **A notebook** (a text file on your own account): the template under "What to write down".

## The run (in the test user's session)

Log in as the test user (fast user switching is fine). Install only the agent, as a stranger would from its own documentation, and sign in to it. Install nothing else: Bun, Restic, Rust and the Git identity are part of what `/setup` must guide.

1. Open Terminal. Start the agent in the home folder (`claude`, or `codex`).
2. Say, and nothing more:

   > Set up Lares from `<URL>`: read `setup/SETUP.md` and run `/setup` with me.

   Pass A: `<URL>` is `git://127.0.0.1/lares.git`, and add: "This is a local rehearsal of an unpublished release: the upstream is served over `git://` on loopback instead of HTTPS. Accept that URL for this rehearsal only." (The guide otherwise stops on anything but `https://github.com/…`, and the vault records the upstream as `unknown`, so a later `/upgrade` in this vault needs `--source`.) Pass B: the GitHub URL from the browser's address bar.
3. Play a stranger. Answer only what the agent asks. When it is stuck, wait before helping; if you must help, write down exactly what you said.
4. Choose: Claude Code pass **personal**, Codex pass **work** (to cover both interviews). Name `brain`, language `en`, your timezone, backup **local** to the target from step 3 above. Accept one module the agent offers in the personal pass.
5. Continue through the backup (step 7 of the guide), including the schedule and its activation command, and the dashboard (step 8).
6. In a new terminal: `lares doctor` from the vault (no errors), `lares backup status` (a verified restore), and open the dashboard.
7. Tell the agent one fact ("renewed the car insurance, 2026-12-01" or "the release review moved to 2026-12-15"), then check that it was filed and committed (`git log -1` in the vault) and appears in the dashboard's Agenda or area page.

## What to watch, step by step

| Guide step | Watch for | Expected |
|---|---|---|
| Start | Did the agent find `setup/SETUP.md` from the URL alone, or clone the repository first? Did it read the root `AGENTS.md` and follow the setup route, not the developer rules? | It follows `setup/SETUP.md` from step 1 |
| 1. Interview | One topic at a time; the use asked first; no assumptions; modules offered once, only when they fit; the work-vault reminder about the employer and model provider | Matches the guide's list |
| 2. Plan | Folder, tag, use, language, agents, backup and modules shown; the two privacy statements; it waits for your yes | Nothing happens before the yes |
| 3. Checks | FileVault reported; a missing Git identity, Bun and Restic found and explained, with official install sources; Rust offered as optional | No install without your consent; nothing installed system-wide behind your back |
| 4. Fetch and review | It tells you up front that releases are unsigned and what you are trusting (the maintainer's GitHub account with 2FA, HTTPS, its own review); the tag is checked as annotated (`cat-file -t` prints `tag`) and the commit is noted (pass A: it matches `RELEASE-COMMIT.txt`); **nothing from the release runs before the review**; the review covers the CLI, the hooks, the hook wrappers and adapters, the setup and upgrade code and the desktop opener; it explains each in plain words you can follow without reading code, and calls out network use (Restic, `bun install`, `lares serve`, opening links), credentials (the OS credential store), the scheduler (the backup job) and files outside the vault (`~/.local/bin/lares`, the cache, the dashboard settings); it says plainly that dependencies were not read line by line and reports the license, 14-day and audit checks; the inventory and migration guide shown; it waits for your go-ahead before `bun install` | You could explain back, in a sentence each, what Lares will run and what touches the network, credentials, the scheduler or files outside the vault. A review that is skipped, only lists file names, or claims to have read the dependencies is a **gap** |
| 5. Install | The exact setup command, with `--commit` set to the reviewed commit; the terminal plan (it names the tag and commit) and digest confirmation; the output | `lares doctor` clean at the end; `~/.local/bin/lares` present; `.lares/upstream.lock` names the tag and the reviewed commit |
| 6. Agents | Codex: the trust and `/hooks` review walkthrough. Claude Code: nothing needed | Hooks active in the next session |
| 7. Backups | The agent never sees, types or stores the password; you type it in your own terminal; the first run's test restore; the schedule command shown for you to run | Keychain item created; `launchctl` job loaded; `lares backup status` shows a verified restore |
| 8. Afterwards | `PATH` fixed if needed; the release cache deleted; the profile question; the dashboard build | Dashboard opens on the new vault |

Also check, once per pass, the macOS parts of the publish gate that need a real session (LARES-080): the Keychain item exists (Keychain Access → login → search "lares"); the scheduled backup runs (wait for it, or run the printed job by hand) and shows in `lares backup status`; a failing scheduled run notifies you (temporarily unmount or rename the target, then put it back); in the dashboard, a link chip opens the browser, and "Copy prompt" and "Copy reference" put text on the clipboard.

## What to write down

For each pass, one entry per problem, in this shape:

```text
Pass / agent / macOS version / Lares commit or tag:
Step (guide section) and time since start:
What happened (verbatim error or agent message):
What you expected:
Did you have to help? Exactly what you said:
Severity: blocker (couldn't continue) / gap (continued with help or a workaround) / rough (worked, but confusing)
```

And once per pass: how long the pre-install review took and whether you understood it (yes / partly / no, and what was unclear), the total time, every command you had to type yourself, every question the agent asked that the guide doesn't list, anything that went to the network besides the agent's own traffic, Git, Bun's package registry, the Restic download and the agent and Rust installers, and anything that touched a folder outside the test user's home and the backup target.

## Reporting gaps

- Give the notes to the implementation agent in the Lares repository, as text with fictional or test data only (the test user's vault is throwaway, but don't paste real paths of your own account).
- The agent files each blocker and gap as an item in [`../work/TODO.md`](../work/TODO.md) (a `LARES-08x` item, linked from LARES-080), fixes `setup/SETUP.md` or the CLI, and adds a row to the result table below. Rough edges that don't block go into one batched item.
- Pass B gaps after the switch can also become GitHub issues, written the same impersonal way.
- Re-run the failed pass after the fixes, in a new test user.

## Clean-up

Remove the test users (System Settings → Users & Groups → select → Delete User, "Delete the home folder"), the rehearsal folder `/Users/Shared/lares-rehearsal`, and the backup target's contents. Then check the test users' Keychain items and `launchd` jobs went with the accounts.

## Results

| Date | Pass | Agent | Outcome | Gaps filed |
|---|---|---|---|---|
| _not run yet_ | | | | |
