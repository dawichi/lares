# Contributing to Lares

Use [demo-vault](demo-vault/) and its fictional persona and bank for development, reports, tests and screenshots. Keep code, docs and commit messages impersonal. Keep real vaults, personal data, raw sources, Git history, credentials and private configuration out of contributions. Run the repository’s verification commands before sharing a change. [Development guide](docs/development.md)

## Propose a vault change

Use `/propose` or `lares propose plan --path <path>` to select the schemas, views, skills, supported module files or app source needed to explain the change. Review the complete patch and issue text. If the scanner blocks the draft, rewrite the examples with the vault owner using fictional data and re-run the plan on the sanitized draft. Scans are heuristic, so review every line and path even when they pass.

After approval, use the reviewed digest to save the patch and issue text locally. Submission requires separate explicit approval. Keep the vault repository local and send only the reviewed artifacts through the contribution channel. The contribution acceptance and sign-off policy is pending maintainer review. [Proposal workflow](docs/architecture/distribution.md#propose) · [Publish-gate question Q-015](docs/questions.md)

## Dependencies

New or upgraded dependencies must have been released at least 14 days earlier. This applies to runtime and development dependencies, including the pinned Bun version and GitHub Actions. Direct dependencies need a justification. Document any approved security-fix exception and keep the lockfiles frozen during verification. [Dependency budget](docs/architecture/dependencies.md)
