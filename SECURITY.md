# Security

## Report a security issue

Report it privately through **GitHub private vulnerability reporting**: open this repository's **Security** tab and choose **Report a vulnerability**. This is the only channel. There is no security email address, and a public issue, discussion or pull request is the wrong place for a vulnerability.

Include:

- the Lares version (the release tag) or commit;
- your operating system and its version, and the agent you use (Claude Code, Codex or another);
- the affected component (for example setup, upgrade, a hook, the dashboard, `lares serve`, backup);
- the steps to reproduce it, and what you expected and observed.

Reproduce it on a throwaway copy of [demo-vault](demo-vault/), which holds only a fictional persona and bank. Never send real vault paths or content, Git history, credentials, Restic passwords, recovery material or backup details.

## What to expect

Lares is maintained on a best-effort basis by one maintainer. There is no bug bounty.

- **Acknowledgement:** within 7 days of your report.
- **Assessment and fix:** as soon as practical, depending on severity. The maintainer keeps you informed in the private report.
- **Disclosure:** the fix ships in a new release tag with a note in its migration guide ([migrations/](migrations/README.md)), and a GitHub security advisory is published once the fix is available. You are credited in the advisory unless you ask not to be.

Please keep the report private until the advisory is published.

## Supported versions

Only the latest release receives security fixes. Upgrade with `/upgrade` in your vault.

## Dependency vulnerabilities

Every dependency is copied into every user's vault, so dependency advisories follow the same channel and these rules ([dependency budget](docs/architecture/dependencies.md)):

- CI blocks a change when `bun audit --audit-level=high` reports a high or critical advisory, or when `cargo audit` reports any advisory for the desktop crates.
- A fixed release is adopted once it is 14 days old. An earlier, security-fix exception is recorded with its reason.
- An advisory that does not affect Lares can be ignored only with a written reason and a review date. The check fails once that date has passed.

## Scope

Report problems that undermine the protections described in the threat model. Examples include setup or upgrade installing a commit other than the pinned, reviewed one (a moved or aliased tag, a non-HTTPS or credential-bearing upstream), accidental approval of security-relevant updates, failures of the Git push and secret-scan guards, dashboard allow-list or read-only violations, loopback and token checks, proposal export of personal data, and encryption or credential-handling failures in backup and restore.

Lares assumes the operating system and unlocked machine are trusted, the vault is outside cloud sync, and full-disk encryption is enabled. The protections cover accidents when an agent uses the normal hooks and CLI. An actively malicious agent, an attacker with access to the unlocked machine, data sent to the agent's model provider, and forgotten Restic passwords are outside those protections. Releases are not signed ([ADR 0021](docs/decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)): a compromise of the maintainer's GitHub account is a known residual risk, mitigated by two-factor authentication and the agent's review, not something Lares can detect on its own. Report a suspected compromise or a suspicious release through the same private channel. [Threat model](docs/security/threat-model.md)
