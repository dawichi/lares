# Delivery Plan

**Status:** Proposed sequencing. Milestones are built and tested in this repository against `demo-vault/` only.

| Milestone | What | Done when |
|---|---|---|
| **M1: Contract core** (done) | Repo scaffold, demo vault v0, core parsers, schema validation, snapshot, `lares doctor` (contract part) | `lares doctor --only contract --vault demo-vault` is clean, the invalid fixtures produce the expected issues, CI is green |
| **M2: CLI and hooks** (done) | `doctor` safety checks (remote, synced folder, FDE, hooks), `today`, `build`, `lares hook *`, Git floor, Claude Code and Codex adapters | A bad commit is blocked, `git push` is blocked, the capability table is verified |
| **M3: Template, modules, setup, backup** (done) | `spec/`, `template/`, module format and media-log, `setup/SETUP.md`, `upstream.lock`, Restic and schedulers, test restore | A fresh temp home is set up from a local tag with `/setup`, including a backup and a test restore |
| **M4: Dashboard** (done: desktop shell, read API, agenda, core views, web mode, declarative views, the Changes view and customization prompts) | Tauri + React app, Rust allow-list, core views, declarative Vega-Lite views, Changes, Data issues, customization prompts, web mode | The dashboard runs on macOS against the demo vault; allow-list conformance and e2e tests pass |
| **M5: finance-ledger** (done) | Mapping engine, demo-bank mapping, reconciliation, shared balances, cross-dataset foreign keys, budget module view | The demo ledger reconciles; the budget view renders |
| **M6: Evolution** (done) | `/upgrade`, `/reset-app`, `/propose`, `migrations/`, the change summary gate | Upgrading the demo vault across two local tags with a local customization works; conflicts stop |
| **M7: Landing** | Astro landing on Vercel with demo-vault screenshots | Deployed, no third-party requests |
| **Publish gate** | Signing fingerprints published, Q-010 and Q-015 resolved (done 2026-12-11); full CI matrix for macOS and Linux (prepared, turns on when public); branch protection with required CI checks on `main` (CI-004); iCloud Desktop & Documents verified in its "on" state; a stranger can complete `/setup` ([rehearsal](operations/stranger-rehearsal.md)); demo vault doctor-clean and privacy-clean; dashboard on macOS; license check (done 2026-12-11); ideally a beta migration validated. **Windows is experimental in v0.1 and not part of the gate** (maintainer, 2026-12-11): its checks are LARES-081 | Maintainer approves making the repository public |

## Publish gate: status

Prepared by LARES-066 (2026-12-11). What is left, and who owns it:

| Item | State | Owner |
|---|---|---|
| Q-010 and Q-015 | Resolved: [`SECURITY.md`](../SECURITY.md), [`CONTRIBUTING.md`](../CONTRIBUTING.md), the PR template | Done |
| Public README with demo screenshots and the quickstart | Done. The fingerprint line is a placeholder until step 1 below | Done (agent) |
| License check | Done: every locked package is MIT-compatible, checked in `bun run check` ([dependencies](architecture/dependencies.md#licenses)) | Done (agent) |
| Demo vault doctor-clean and privacy-clean | Done: doctor, `.git/privacy-scan.sh`, and a review for real names and companies | Done (agent) |
| macOS and Linux CI matrix | Prepared in `ci.yml`. It starts by itself when the repository is public and has never run (LARES-090) | Agent fixes the first failures after the switch |
| Stranger `/setup` rehearsal, passes A and B, with Claude Code and Codex | Checklist ready: [operations/stranger-rehearsal.md](operations/stranger-rehearsal.md) | Maintainer runs it; agent fixes the gaps |
| macOS backup on a real account (Keychain, `launchd`, a scheduled run, the failure notification) and the dashboard's clipboard and link-chip buttons pressed by hand | Folded into the rehearsal | Maintainer |
| Maintainer-only steps 0–8 below | Not started | Maintainer |
| Linux checks that need a person (Secret Service, `systemd`, a real desktop session, `xdg-open`) | Still listed in LARES-080. Linux is experimental, so these could move out of the gate like the Windows checks | Maintainer decides |

## Maintainer-only steps, in order

Agents never do these: they change repository settings, publish, sign, or need the maintainer's keys and machine. `<owner>` is the GitHub account that owns the repository. Run the commands from the Lares checkout unless a step says otherwise.

**0. Decide about commit authorship, before anything is public.** 60 of the 61 commits carry the maintainer's name and GitHub no-reply address as author and committer, and those match the private privacy-scan term list. File contents and commit messages in the whole history are clean (checked on 2026-12-11 against the same list). Either accept that the authorship becomes public, or rewrite it before the switch (for example `git filter-repo --mailmap <file>` in a fresh clone). Rewriting needs a force push, which only the maintainer may do.

**1. Publish the signing fingerprints.**

```sh
ssh-keygen -t ed25519 -C "lares release signing" -f ~/.ssh/lares-release      # or reuse an existing signing key
gh ssh-key add ~/.ssh/lares-release.pub --type signing --title "Lares release signing"
mkdir -p release
printf '%s %s\n' "lares-release" "$(cut -d' ' -f1,2 ~/.ssh/lares-release.pub)" > release/allowed-signers
ssh-keygen -lf release/allowed-signers                                          # the SHA-256 fingerprint
curl -s https://api.github.com/users/<owner>/ssh_signing_keys                  # the same key must be listed
```

Replace the placeholder line under "Release signing" in `README.md` with the fingerprint (for example `` - `SHA256:…` (ED25519), principal `lares-release` ``). Run the full local suite, then commit `release/allowed-signers` and `README.md` together. The principal is only a label in the file and doesn't need to be an email address. Setup reads the user's independently checked copy (`--signers`). Later, `/upgrade` accepts a replacement file only from a release signed by a key already in this file ([ADR 0018](decisions/0018-release-authenticity-and-review.md)).

**2. iCloud Desktop & Documents in its "on" state** ([platform checks](security/platform-checks.md), "Limits"). On a Mac signed in to iCloud, open System Settings → *your name* → iCloud → Drive and turn on **Desktop & Documents Folders**. Wait for the first sync. Then:

```sh
ls ~/Library/Mobile\ Documents/com~apple~CloudDocs/ | grep -xE 'Desktop|Documents'
defaults read com.apple.finder FXICloudDriveDesktop; defaults read com.apple.finder FXICloudDriveDocuments
for parent in ~/Documents ~/Desktop; do
  mkdir "$parent/lares-icloud-check" && git archive HEAD demo-vault | tar -xf - -C "$parent/lares-icloud-check"
  bun run lares doctor --only safety --vault "$parent/lares-icloud-check/demo-vault"   # expect safety.synced-folder
done
```

Both doctor runs must report `safety.synced-folder`, not `safety.sync-unknown`. Write down the macOS version and the four values. Delete the two `lares-icloud-check` folders yourself, and turn the setting back off if you don't use it. An agent then records the result in `security/platform-checks.md`.

**3. Rehearse `/setup` as a stranger, pass A** ([checklist](operations/stranger-rehearsal.md)), with Claude Code and with Codex. The agent fixes the gaps before step 4.

**4. Switch the repository to public.** Check that CI on `main` is green (`gh run list --branch main --limit 1`). Then open the repository's Settings → General → Danger Zone → **Change repository visibility** → Make public, or run:

```sh
gh repo edit <owner>/lares --visibility public --accept-visibility-change-consequences
```

The next push to `main` (or Actions → CI → Run workflow) starts the macOS and Linux jobs. Wait for one green run of every job before step 5: a check can be required only after it has reported once.

**5. Branch protection with the required checks (CI-004).** Open Settings → Branches → Add classic branch protection rule for `main` → Require status checks to pass, and pick the five checks below. Leave "Do not allow bypassing the above settings" off, so the maintainer can still push to `main` directly (no pull requests before v1). Or run:

```sh
gh api -X PUT repos/<owner>/lares/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": {
    "strict": false,
    "contexts": [
      "Validate (Linux)",
      "Desktop path rules (Rust, no system packages)",
      "Validate (macOS)",
      "Dashboard build and self-tests (macOS)",
      "Dashboard build and self-tests (Linux)"
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

The Windows job is never required. Then set CI-004 in [`project-standards.yml`](project-standards.yml) to compliant.

**6. Enable private vulnerability reporting.** Open Settings → Advanced Security → **Private vulnerability reporting** → Enable, or run `gh api -X PUT repos/<owner>/lares/private-vulnerability-reporting`. Check that the Security tab shows "Report a vulnerability" to a signed-in account that isn't yours. [`SECURITY.md`](../SECURITY.md) points there.

**7. The signed `v0.1.0-beta` tag.** Move the notes from [`migrations/unreleased.md`](../migrations/unreleased.md) into `migrations/v0.1.0-beta.md`. This is the first public release, so a fresh setup has nothing to migrate: the guide can say so and keep the notes for reference. Reset `unreleased.md` to its header, run the full local suite, commit and push, and wait for a green CI. Then:

```sh
git -c gpg.format=ssh -c user.signingkey="$HOME/.ssh/lares-release" tag -s -m "Lares v0.1.0-beta" v0.1.0-beta
git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release/allowed-signers verify-tag v0.1.0-beta
git push origin v0.1.0-beta
```

`v0.1.0-beta` matches the release-tag rule (`RELEASE_TAG` in `cli/src/release.ts`). A GitHub release for the tag is optional: `gh release create v0.1.0-beta --verify-tag --prerelease --notes-file migrations/v0.1.0-beta.md`.

**8. Rehearse pass B** on the public repository and the real tag, before announcing anything. If it fails badly, the repository can go back to private while the gaps are fixed.
