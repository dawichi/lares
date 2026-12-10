# Contributing to Lares

Thank you for your interest. Lares is young, and until v1 its design is still settling.

## What is welcome now

- **Issues:** bug reports, setup problems, documentation gaps, and proposals for vault changes (below).
- **Discussions:** questions, ideas, and how you use your vault.
- **Security problems:** never in an issue or discussion. Use private vulnerability reporting ([SECURITY.md](SECURITY.md)).

## Pull requests: not accepted until v1

**Pull requests are not accepted before v1.** A pull request opened before then is closed without review, however good it is. This is not about the quality of the work: the formats, the contract and the architecture are still changing, and one maintainer can't review outside changes yet. Open an issue instead; if your idea is taken, the change is made upstream and the issue credits you.

This policy is revisited at v1. Until then, this file is the source of truth.

## Sign-off (DCO)

When pull requests open, every commit in one must carry a `Signed-off-by:` line, certifying the [Developer Certificate of Origin 1.1](https://developercertificate.org/): that you wrote the change or have the right to submit it under the project's MIT license.

```sh
git commit -s -m "fix: describe the change"
```

The sign-off uses your real name or a consistent public identity, and an email address you can be reached at. There is no CLA.

## Privacy in every contribution

Use [demo-vault](demo-vault/), with its fictional persona and bank, for reports, examples, tests and screenshots. Keep real vaults, personal data, raw sources, Git history, credentials and private configuration out of issues and discussions. Keep code, docs and commit messages impersonal.

## Propose a vault change

Use `/propose` or `lares propose plan --path <path>` in your vault to select the schemas, views, skills, supported module files or app source needed to explain the change. Review the complete patch and issue text. If the scanner blocks the draft, rewrite the examples with fictional data and re-run the plan on the sanitized draft. Scans are heuristic, so review every line and path even when they pass.

After approval, use the reviewed digest to save the patch and issue text locally. Submission needs separate explicit approval. Keep the vault repository local; open an issue with the reviewed issue text and attach the reviewed patch. [Proposal workflow](docs/architecture/distribution.md#propose)

## Working on the repository

The [development guide](docs/development.md) covers the toolchains and the full local suite. New or upgraded dependencies must have been released at least 14 days earlier, including the pinned Bun version and GitHub Actions; direct dependencies need a justification. [Dependency budget](docs/architecture/dependencies.md)
