# ADR 0018: Pin release signers and review changes before applying them

- **Status:** Accepted by the maintainer for M6
- **Date:** 2026-12-08
- **Extends:** [0010](0010-upgrade-lockfile-and-three-way-merge.md), [0015](0015-module-package-format.md)
- **Superseded by:** [0021](0021-unsigned-releases-tag-pinning-and-agent-review.md), for release signing only (signed tags, the pinned allowed-signers file, fingerprints and rotation). The review flow and the rest of this ADR stand.

Fresh setup and upgrade targets require an SSH-signed annotated release tag (Q-001). Setup pins the reviewed allowed-signers file into the vault on first use. Check signer fingerprints independently against the README, the landing page and the maintainer's GitHub signing keys. The maintainer publishes and signs release tags. An already authorized signer may authorize a replacement file in a signed release. A vault owner can manually re-trust a file after independent verification. Legacy installations can recover their original base only at the commit and hashes already pinned in their lock.

The change summary binds approval to the plan digest. For changes to hooks, adapters, dashboard file access or capabilities, permissions or dependencies, the CLI renders the plan and prompts for its digest in an interactive terminal. The agent pre-bash hook refuses that apply path. These are accident guards. A deliberate actor with control of a terminal or the vault can bypass them, as with other hooks.

Migration guides are Markdown. Any migration edits performed by an agent use the existing hooks. Dashboard application code is human-editable (Q-019). Agent customizations remain declarative. The built-in finance-ledger UI remains the v1 exception and module UI stays deferred.

Proposal drafts use explicitly selected framework changes. The export blocks on secret or personal-data findings and leaves rewriting to the user and their agent. Publishing is a separate, explicitly authorized operation.
