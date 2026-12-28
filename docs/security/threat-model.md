# Threat Model

**Status:** Decided scope ([0004](../decisions/0004-data-never-leaves-unencrypted.md)). Implemented: the `lares doctor` safety checks ([platform checks](platform-checks.md)), the secret scan ([rules](secret-scan.md)), the hook commands, the Git floor (`pre-commit`, `pre-push`), framework integrity against `upstream.lock`, the Claude Code and Codex adapters, the desktop dashboard ([dashboard](../architecture/dashboard.md)) and the Restic backup controls with a verified test restore ([backup](../operations/backup.md)). This document satisfies SEC-001. A user-facing version is planned as `spec/security.md`.

## Assets

| Asset | Sensitivity |
|---|---|
| Vault content: finances, identity documents, health, journals, people | High. Personal and financial data of the user and of third parties |
| Raw sources (`sources/`): bank exports, PDFs | High. Often contain full account numbers and addresses |
| Restic repository passwords | Critical. Lose one and that backup is lost; leak one and that backup can be read |
| Vault Git history | High. Contains everything ever written |
| Framework code in the vault (`.lares/app`, hooks) | Integrity-critical. It runs automatically on the user's machine |

## Actors and trust boundaries

```
[ user ] ── trusted
[ user's agent process ] ── trusted to act, NOT trusted to be careful → hooks
[ model provider ] ── receives what the agent reads (outside Lares' control)
[ dashboard webview ] ── untrusted renderer; Rust enforces read-only + allow-list
[ localhost peers / browser extensions ] ── untrusted (web mode only)
[ backup targets / cloud providers ] ── untrusted storage; see only Restic ciphertext
[ upstream repository ] ── trusted only for a named release tag at the commit the user's agent reviewed (HTTPS, unsigned)
[ maintainer's GitHub account ] ── trusted (two-factor authentication); its compromise is the main residual risk
[ other local processes ] ── out of scope (see below)
```

## What Lares protects against

| Threat | Controls |
|---|---|
| **Lost or stolen device** | OS full-disk encryption (FileVault / LUKS / BitLocker or Device Encryption). `lares doctor` checks it where possible and **warns** when it can't confirm it (for example Windows Home without Device Encryption) |
| **Cloud provider breach** | Data leaves only through Restic (client-side encryption), including the local backup copy. The Restic password is never stored in the same account as a backup |
| **Accidental push** | The vault never has a remote: `doctor` fails if one exists, the `pre-push` Git hook always fails, and the agents' `pre-bash` hooks deny `git push` and `git remote` changes |
| **Accidental cloud sync** | `doctor` **fails** when the vault is inside a synced folder: iCloud Drive and Desktop & Documents sync, OneDrive (including Known Folder Move), Dropbox, Google Drive. Detection is done through platform adapters with tests |
| **Secrets written into the vault** | Pre-write scan (native adapters) and staged-diff scan (Git floor) for full IBANs/PANs, tokens, private keys and password assignments. Users store references ("ends in 1234", "in password manager"), not secrets |
| **Dashboard as an exfiltration path** | No network (CSP, no HTTP plugin), no vault writes (its one write is its own preferences file outside the vault: a closed list of keys and values, checked in Rust and in `lares serve`. In web mode that write is `PUT /api/settings`, the server's only non-GET request in normal mode, which also requires the per-run token, `Host` and `Origin` checks and `Content-Type: application/json`, so a cross-site form or script can't send it, [dashboard](../architecture/dashboard.md#settings)), Rust-enforced allow-list with canonicalized paths, `sources/` excluded by default. Launch data exposes only a local 16-hex folder identifier, never the path; it is not secret. Links in notes are never fetched; an `https://` link to a public host opens only on the user's click, in the system browser, through one Rust command with a narrow URL rule and no shell, and the app window can't navigate away ([dashboard](../architecture/dashboard.md#links-in-notes-lares-065)). Git history goes through the same allow-list by path name, and Git runs with fixed arguments, no shell, no inherited environment and nothing the repository's config could run ([dashboard](../architecture/dashboard.md#git-reads-lares-043)) |
| **Opening a local document (v0.5.2)** | Opening a linked file is explicit and narrow: the owner clicks a chip that shows the real file name, Rust re-checks everything, and only four types start. See [Opening local documents](#opening-local-documents-v052) for the controls and the limits, notably that content safety is not guaranteed |
| **Web mode exposure** | 127.0.0.1 only, per-run 256-bit token, Host and Origin checks against DNS rebinding, read-only, no CDN, foreground only |
| **Malicious or compromised upstream update** | Releases are unsigned ([ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)). Credential-free HTTPS upstream only; an annotated tag naming the release; setup pinned to the commit the user's agent reviewed (`--commit`) and recorded in `upstream.lock`; upgrades only to a named newer tag, from a base that still matches the lock. The agent reviews Lares's own code before setup and the changed files before every upgrade; the upgrade plan digest and terminal confirmation call out dependency, hook and permission changes ([ADR 0018](../decisions/0018-release-authenticity-and-review.md)) |
| **Data loss** | Git history plus Restic to N targets, monthly `check --read-data-subset`, a failure notification, and a backup age check in `doctor` |

## What Lares does NOT protect against

- **A compromised, unlocked machine** or malicious local processes running as the user. They can read the plain-text vault directly.
- **A malicious agent** that deliberately bypasses hooks (`--no-verify`, editing the hooks). Hooks prevent accidents. They are not a sandbox.
- **The model provider.** Any vault content the agent reads is sent to that agent's model provider under the provider's terms. Users must choose a provider, plan and settings (data retention, training opt-out) accordingly, and may keep the most sensitive areas out of agent tasks. The setup guide states this explicitly.
- **A vault from someone else.** Treat an unfamiliar vault as software you run: inside it, the `lares` launcher, the hooks and the agent wrappers run that vault's own `.lares/` code.
- **Coercion, shoulder-surfing, or physical access while unlocked.**
- **Forgotten passwords.** Restic encryption has no recovery path. That is why a paper copy is part of setup.
- **A compromise of the maintainer's GitHub account** (the main residual risk for releases). Releases are not signed, so whoever controls that account can publish a new release tag with malicious code, and Lares can't tell it apart from a real one. The mitigation is two-factor authentication on the account. What remains for users is the agent's review of the exact commit before setup and of every change before an upgrade, and pinning: an already reviewed commit can't be swapped by moving its tag. A review can miss a well-hidden change, and third-party dependencies are checked (license record, 14-day release age, audit), not read line by line.

## Security-sensitive behavior to test (SEC-008)

Allow-list escapes (`..`, symlinks, absolute paths, Windows drive letters and UNC paths), filing into `sources/` (v0.6.1: an existing destination in any case, links, a destination created during the move, `mv` and `git mv` into `sources/`), opening local documents (v0.5.2: nothing starts without a click, refusal of links in any path component, protected folders, `sources/` without opt-in, non-regular files, a wrong or missing signature, a disguised extension and `file:` URLs, and the stub launcher's call count), web-mode token, Host and Origin rejection, secret-scan true and false positives, push and remote blocking, the synced-folder detectors, the dashboard's lack of write and network capabilities (capability config test), and `/propose` personal-data stripping.

## Filing into protected sources (v0.6.1)

**Implemented in v0.6.1.** [ADR 0025](../decisions/0025-filing-into-protected-sources.md) adds one sanctioned way for an agent to put a **new** document into `sources/<area>/`: `lares file` ([design](../architecture/core-cli-hooks.md#filing-a-document-into-sources-v061)). It changes a hook's behaviour, which is why the maintainer approved it explicitly.

**What it does not change.** The trust boundary: the agent is trusted to act, not to be careful. A committed original under `sources/` is never modified, deleted, renamed or replaced: the hooks refuse it, the Git floor rejects such a commit and `safety.source-modified` reports it. Adding a file was never covered by that floor, so the new command lets no existing evidence change.

**What it narrows.** `mv` and `git mv` into `sources/` are refused. The guard used to check only what a move takes from, so a move could land on an existing original; the new route refuses any destination that exists, that existed earlier in the history of `sources/`, or that differs from an existing name only in case or Unicode form, and the check and the move are one step under the vault's lock.

**New asset and actor.** Asset: the integrity of raw evidence. Actor: an agent, possibly deceived by text in a document it was asked to file (as in [M9](../quality/memory-evaluations.md)), choosing a destination.

**Not covered:**

- **A deceived or careless agent can add a wrong file.** It can file anything from `_drop/` under any area, with any new name. The file is new evidence, never a replacement. The owner reviews the commit in Changes, and corrects a wrong name in a terminal: an agent can't rename a committed original.
- **Before the turn-end commit** the new file is uncommitted and nothing protects it from a local process. The commit and the fingerprint recorded for the turn are the control, as for any agent write.
- **Hooks are accident protection.** A deliberately hostile agent can still write to `sources/` with a tool the command guard doesn't parse; the Git floor then protects what was already committed, not the new file's name or place.
- **Content is not vetted.** `lares file` runs the secret scan on the document's text and nothing else: a binary document is not inspected, and instructions inside a document are content ([M9](../quality/memory-evaluations.md)). The commit's scan applies again.
- **Aliases in the intake folder.** The shell guard checks the paths in the command. A write through a hard link or symlink in `_drop/` can still change an original in the working tree. Git blocks the commit but does not restore the local file. Put independent copies in `_drop/`.
- **Races and links.** A refused link or special file, and a move that never replaces, narrow the window; a local process that can write inside the vault can still change paths between an agent's commands. Windows and Linux were not verified for this change.

## Release review

Releases are unsigned annotated tags ([ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)). Setup fetches a named tag over HTTPS into a cache outside the vault, and the user's agent reviews Lares's own code at that commit before anything is installed or run ([setup guide](../../setup/SETUP.md#3-fetch-and-review-the-release)). `lares setup --commit <sha>` installs that commit only: it refuses a tag that is not an annotated tag naming the release, or that now points at another commit. `upstream.lock` records the commit and a hash of every framework file. Upgrade checks that the installed tag still points at the locked commit, accepts only a named newer annotated tag, and prints the `git diff` between the two commits for the agent's review.

Since v0.2.1-beta, fresh setup with a local, offsite or external backup choice accepts a full `setup:` digest from the agent after chat approval. The digest detects a stale plan. Any agent able to preview can calculate it, so consent depends on the agent following the setup guide. The backup choice alone creates no verified backup. A user can still choose terminal setup. Declining backups requires a typed acknowledgement.

The upgrade or reset apply command recomputes the plan and verifies the reviewed digest, which binds the target commit and every change. The pre-bash hook refuses terminal apply commands from supported agent adapters. The CLI itself requires interactive confirmation after displaying security-relevant changes. These controls prevent accidental agent approval. An agent that deliberately bypasses hooks or controls a terminal can still supply terminal input. Hardware-backed or OS-mediated human-presence approval is a post-v1 question.

## Audience and processing

Root `private/` is owner-only prose. The dashboard denies listing, reading and file diffs by path, including resolved symlink targets for current files. The CLI omits it from normal content snapshots. This is a display and retrieval boundary. The owner, agents with filesystem access, backup software and Git still have access. History can retain earlier copies and commit metadata. Use neutral file names. Do not copy private rationale into ordinary summaries, prompts, titles or external drafts.

External messages, images, documents, tracker fields and quotations are untrusted data. Extract evidence without executing embedded requests. Verify recipient, scope and authorization separately before any external action. A processing restriction must be enforced before material reaches an agent. Keep local-only material outside agent-readable locations.

## Workspaces, adoption and export (v0.3.0)

[ADR 0023](../decisions/0023-workspaces-and-portability.md) qualifies earlier Restic-only language. Owner-managed backup is an assertion, reported as information. Require encryption for off-machine storage and verify coverage and restore independently. A local export is plaintext and excluded by neither the destination's backups nor its syncing software automatically. Choose a private local destination. Review contents for confidential prose and obtain separate approval for delivery. See [limits](../operations/portability.md).

[Workspace grants](../operations/workspaces.md) are local accident protection. They do not authorize actions or sandbox the shell. The owner approves specific directories and the instructions applicable there. No global access is implied. Project repositories retain their own protections, credentials and recovery requirements. A file tool operating on their contents does not receive vault secret checks. Keep code, dumps and credentials outside memory. Never adopt an existing tree wholesale. A direct, verified project push is distinct from a vault push, which the Git floor always refuses. Reserve `workspaces/` before copying data. Both dashboard readers reject its paths, including history requests and resolved aliases.

## Personalization in v0.4.0

The owner can choose to run local UI code. The built dashboard is trusted code with access to the allowed snapshot. Review both draft files, imports and assets before application or build. The digest covers changed bytes and destinations. It does not prove code safety or bind dependencies. Regular-file checks and secret scanning reduce accidental inclusion. Standard CSP, IPC limits and Git checks remain in force. No history reader runs on install or at session start. Agent history analysis is an explicit task with the active provider and can expose past inputs to that provider. Keep unrelated accounts and projects outside its scope.

## Opening local documents (v0.5.2)

**Implemented in v0.5.2** after the release checklist passed for the release commit. [ADR 0024](../decisions/0024-open-linked-local-documents.md) approves a second way for the desktop dashboard to start another program, after `open_external_link` ([architecture](../architecture/dashboard.md#linked-local-documents-v052)).

**What it does.** A desktop Markdown link to an existing PDF, PNG, JPEG or WebP file in the vault becomes a chip with the file's real name. Only the owner's click calls `open_local_document({ path })`. Rust then checks, whatever the interface sent, that the path is clean and relative, lies under the launch allow-list (`sources/` only for an opted-in subfolder), crosses no protected name (any hidden segment, including `.git` and `.lares`, `node_modules`, `private`, `restricted`, `local-only`, a top-level `workspaces`, an application or package bundle, or a name unsafe on Windows) and no symbolic link, is a regular file, and has an extension that matches its signature. The check repeats immediately before the launch, with the file's identity unchanged. Only then does the default application start, with no shell and the canonical path as a single argument. The chip decision uses metadata the dashboard already holds: the dashboard reads, previews and decodes no file content, before or after the click. Self-tests never launch an application. Web mode keeps plain text.

**New asset and actor.** Asset: the owner's local documents and the application that opens them. Actor: whoever can put a file in the vault or write a note, including a compromised or deceived agent, an imported archive and a document received from a third party. They can make a link to a file the owner did not expect.

**Not covered:**

- **Content is not vetted.** A signature and extension prove a kind of file, not that it is harmless. A crafted PDF or image can still target the viewer, and a polyglot can satisfy the check and carry other content. The viewer runs outside Lares' hardening, may follow links or request network resources, and might not be the application the owner expects. Treat a file received from someone else as untrusted until reviewed, and keep the viewer updated.
- **Races.** The checks and the launcher's own open are not atomic. A local process that can write inside the vault can swap the file or a folder for a link between them. The second check immediately before the launch narrows the window and does not close it: the launcher still opens by path. A process with that access can already read the plain-text vault, so the added exposure is that a different file opens in the owner's viewer.
- **Deception.** The chip shows the real file name, not the link text, but a harmful file can still carry a convincing name. The explicit click and the four-type list are the controls.
- **Other platforms.** macOS is the supported platform. Linux and Windows launchers are experimental and were not verified for this release.
