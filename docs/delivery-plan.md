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
| **Publish gate** | The maintainer's GitHub account has two-factor authentication (releases are unsigned annotated tags, [ADR 0021](decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)); Q-010 and Q-015 resolved (done 2026-12-11); full CI matrix for macOS and Linux (prepared, turns on when public); branch protection with required CI checks on `main` (CI-004); iCloud Desktop & Documents verified in its "on" state; a stranger can complete `/setup` ([rehearsal](operations/stranger-rehearsal.md)); demo vault doctor-clean and privacy-clean; dashboard on macOS; license check (done 2026-12-11); ideally a beta migration validated. **Windows and Linux are experimental in v0.1, and their person-only checks are not part of the gate** (maintainer, 2026-12-11): Windows is LARES-081, Linux is LARES-082 | Maintainer approves making the repository public |

## Publish gate: status

Prepared by LARES-066 and LARES-067 (2026-12-11). What is left, and who owns it:

| Item | State | Owner |
|---|---|---|
| Q-010 and Q-015 | Resolved: [`SECURITY.md`](../SECURITY.md), [`CONTRIBUTING.md`](../CONTRIBUTING.md), the PR template | Done |
| Public README with demo screenshots and the quickstart | Done; plainer since LARES-068 (no trust section: the setup guide's look-over and [ADR 0021](decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md) cover it) | Done (agent) |
| Release signing | Dropped for the beta (LARES-067, [ADR 0021](decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)): no allowed-signers file or fingerprints; setup pins the reviewed commit, and the agent reviews Lares's code before installing it | Done (agent) |
| Commit authorship | Resolved: the maintainer accepts that the authorship of the history (name and GitHub no-reply address) becomes public (2026-12-11). File contents and commit messages were checked clean against the privacy-scan list the same day. No rewrite | Done (maintainer) |
| License check | Done: every locked package is MIT-compatible, checked in `bun run check` ([dependencies](architecture/dependencies.md#licenses)) | Done (agent) |
| Demo vault doctor-clean and privacy-clean | Done: doctor, `.git/privacy-scan.sh`, and a review for real names and companies | Done (agent) |
| macOS and Linux CI matrix | Running since the repository went public (2026-12-13). Its first runs found the dashboard self-test race fixed in LARES-069; the Windows job stays non-required (LARES-081) | Done (agent) |
| Repository public, branch protection with the five required checks, private vulnerability reporting | Done (2026-12-13): maintainer-only steps 4, 5 and 6 below | Done (maintainer) |
| iCloud "Desktop & Documents" check (step 2) and the stranger `/setup` rehearsal, passes A and B (steps 3 and 8) | Skipped by maintainer decision (2026-12-13): the first friendly testers act as the rehearsal, and their reports are fixed like rehearsal gaps. The [checklist](operations/stranger-rehearsal.md) stays as a guide for watching a tester's setup | Maintainer |
| Independent review before the beta (Codex, 2026-12-13) | Fixed in LARES-069: concurrent imports, the global `lares` command with two vaults, backup status per repository, the recovery procedure, and the "should fix" items | Done (agent) |
| macOS backup on a real account (Keychain, `launchd`, a scheduled run, the failure notification) and the dashboard's clipboard and link-chip buttons pressed by hand | With the first friendly testers, on their own machines (LARES-080) | Maintainer and testers |
| Maintainer-only steps 1 and 7 below | Two-factor check and the `v0.1.0-beta` tag: pending | Maintainer |
| Linux checks that need a person (Secret Service, `systemd`, a real desktop session, `xdg-open`) | Moved out of the gate to LARES-082 (Linux is experimental, like Windows in LARES-081). The Linux CI jobs stay in the gate | Maintainer, after v0.1 |

## Maintainer-only steps, in order

Agents never do these: they change repository settings or the maintainer's account, publish, or need the maintainer's machine. `<owner>` is the GitHub account that owns the repository. Run the commands from the Lares checkout unless a step says otherwise.

**1. Check that the GitHub account has two-factor authentication.** Releases are not signed, so the account that owns the repository is the release's trust anchor ([ADR 0021](decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)). Open github.com → Settings → Password and authentication and check that two-factor authentication is on, with a recovery method (recovery codes stored offline, or a second key). Or run:

```sh
gh api user --jq .two_factor_authentication     # must print true (null means the token lacks the user scope: check in the browser)
```

Keep it on for as long as the repository publishes releases. Review the account's SSH keys, personal access tokens and authorized applications on the same page, and remove any you don't use.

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

**7. The `v0.1.0-beta` release tag.** A release is a normal annotated tag on a green `main` commit, created and pushed by the maintainer; it is not signed. Move the notes from [`migrations/unreleased.md`](../migrations/unreleased.md) into `migrations/v0.1.0-beta.md`. This is the first public release, so a fresh setup has nothing to migrate: the guide can say so and keep the notes for reference. Reset `unreleased.md` to its header, run the full local suite, commit and push, and wait for a green CI. Then:

```sh
git switch main && git pull --ff-only
gh run list --branch main --limit 1                  # the latest run on main must be green
git tag -a v0.1.0-beta -m "Lares v0.1.0-beta"
git cat-file -t v0.1.0-beta                          # must print "tag" (annotated; setup refuses a lightweight tag)
git rev-parse v0.1.0-beta^{commit} HEAD              # both lines must be the same commit
git push origin v0.1.0-beta
git ls-remote --tags origin 'v0.1.0-beta*'           # the tag object and, with ^{}, the same commit
```

`v0.1.0-beta` matches the release-tag rule (`RELEASE_TAG` in `cli/src/release.ts`). **Never move or delete a pushed release tag:** setups pin the commit their agent reviewed and refuse a moved tag, and upgrades check the installed tag against the commit in each vault's lock. Fix a bad release with a new tag. A GitHub release for the tag is optional: `gh release create v0.1.0-beta --verify-tag --prerelease --notes-file migrations/v0.1.0-beta.md`.

**8. Rehearse pass B** on the public repository and the real tag, before announcing anything. If it fails badly, the repository can go back to private while the gaps are fixed.
