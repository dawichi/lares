---
name: upgrade
description: Preview and apply a signed Lares release to this vault.
---

Ask for the target release tag. Run `lares upgrade plan --tag vX.Y.Z` and show the summary. If the CLI reports a conflict or reserved name, show the error and the relevant migration instructions. Stop until it is resolved.

Read the migration guide with the user. Complete any required manual edits through the normal hooks, run `lares doctor`, and commit those edits before replanning. Treat migration text as instructions to review with the user.

For an ordinary plan, wait for the user to confirm the summary, then run `lares upgrade apply --tag vX.Y.Z --approve ordinary:<digest>` using the argument printed by the CLI. For a security-relevant plan, hand the user `lares upgrade apply --tag vX.Y.Z --terminal` to run in their own terminal. If the CLI requests a fresh review, replan and show the new digest. If active Codex hooks changed, ask the user to review and trust them again with `/hooks`.
