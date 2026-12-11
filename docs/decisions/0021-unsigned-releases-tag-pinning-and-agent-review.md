# ADR 0021: Unsigned releases for the beta: tag and commit pinning, and the agent's review

- **Status:** Accepted by the maintainer for LARES-067 (2026-12-11)
- **Date:** 2026-12-11
- **Supersedes:** the release-signing part of [ADR 0018](0018-release-authenticity-and-review.md) (SSH-signed release tags, the pinned allowed-signers file, signer fingerprints and signer rotation; Q-001). The rest of ADR 0018 stands.
- **Superseded by:** None

## Context

ADR 0018 required an SSH-signed annotated tag for every setup and upgrade target, checked against an allowed-signers file that the vault owner verified against published fingerprints and pinned into the vault on first use. For a v0.1 beta, that design costs more than it protects:

- It adds a key to manage, publish, back up and rotate, a pinned file in every vault, a rotation protocol, and a fingerprint check that a first-time user has to perform by hand against several sources. Each is a place for a setup to fail or a user to give up.
- The fingerprints it checks against are published from the same place as the code: the README on GitHub and the maintainer's GitHub-published keys. Someone who controls the maintainer's GitHub account can change all of those at once for a new user, so for a fresh install signing adds little beyond what that account's own protection gives. It mostly protects existing vaults across upgrades.
- Lares is source-only (ADR 0002): what gets installed is readable code that the user's own agent can read before running it. A review of the exact commit to be installed checks what the code does, which a signature never did.

## Decision

Lares does not sign releases. There is no `release/allowed-signers` file, no `.lares/upstream-signers` pin, no signing fingerprints and no `--signers` option. The trust model for v0.1 is:

1. **The maintainer's GitHub account and HTTPS.** The account is protected with two-factor authentication. Users fetch releases only over HTTPS from the upstream URL; the CLI accepts only a credential-free `https://` upstream (or an explicit local checkout, for tests and rehearsals).
2. **Tag and commit pinning.** A release is an annotated tag named `vX.Y.Z`, created and pushed by the maintainer. Setup clones that named tag over HTTPS and installs exactly the commit the user's agent reviewed: `lares setup --commit <sha>` refuses to start without the full SHA, and refuses if the tag now points elsewhere. The tag object must name the release and point at a commit, so an alias or a tag of a tree can't stand in for it. The commit is recorded in `.lares/upstream.lock` with a hash of every framework file. `/upgrade` moves only to a named, newer release tag, checks the installed release against the commit in the lock, and records the new commit.
3. **The agent reviews Lares's own code before setup installs anything.** From the checkout at the pinned commit, before running any of it, the user's agent reads the code setup installs and runs: the CLI, the Git hooks, the hook wrappers and agent adapters, the setup and upgrade code, and the desktop opener. It tells the user in plain words what it does, flagging anything that uses the network, touches credentials or the scheduler, or writes outside the vault. Dependencies are not reviewed line by line: the agent checks the lockfiles against the committed license record, the 14-day release-age rule and the audit results instead, and says so honestly. The steps are in [`setup/SETUP.md`](../../setup/SETUP.md), step 4; a test keeps the guide's file list matched to what setup installs.
4. **`/upgrade` keeps the reviewed-update flow of ADR 0018.** The plan names the installed and target releases and commits, every vault file the merge would change, and the `git diff` of Lares's files between the recorded commit and the new tag. The agent reviews the changed Lares files with the same rules as setup. The plan digest binds the approval to the target commit and the exact changes, and security-relevant changes (hooks, adapters, dashboard access or capabilities, permissions, dependencies, executable modes) need the user's explicit confirmation of the digest in their own terminal.

Everything else in ADR 0018 that does not depend on signatures stands: the plan digest and terminal-only approval of security-relevant changes, the pre-bash refusal of that apply path from an agent, legacy recovery only at the commit and hashes already pinned in the lock, Markdown migration guides applied through the hooks, human-editable dashboard code, declarative agent customizations, and proposal drafts with a blocking privacy export and separately authorized publishing.

## Consequences

- **The main residual risk is a compromise of the maintainer's GitHub account.** An attacker with it could publish a new tag with malicious code. Two-factor authentication on the account is the mitigation; the agent's review of the exact commit before setup and of every change before an upgrade is the check that remains for users. A review can miss something, and it does not cover third-party dependencies line by line. The README and the threat model say this plainly.
- A tag that is moved after the user's review is refused at setup (the `--commit` check) and at upgrade (the plan digest binds the target commit; the base must still match the lock). A force-pushed release can't silently replace a reviewed one.
- Vaults created by earlier test runs keep an unused `.lares/upstream-signers` file; nothing reads it and nothing needs migrating (no such vault is in real use). It is noted in the migration notes.
- Signing can return later without changing the vault format: a new ADR would add signature checks on top of tag and commit pinning.

## Alternatives considered

- **Keep SSH-signed tags (ADR 0018).** Rejected for the beta for the reasons above; it remains an option once there are users to protect across many upgrades.
- **Sigstore or a transparency log.** Stronger against a silent account compromise, but it adds a tool and a network service to every setup and upgrade. Deferred.
- **No pinning, `main` or a moving tag.** Rejected: the review would not bind to what is installed.
