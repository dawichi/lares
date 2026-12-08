# Security

## Report a security issue

Use **[private reporting channel to be supplied by the maintainer]**. Include the Lares version or commit, operating system, affected component, and expected and observed behavior. Keep the report private while it is being assessed. Use a throwaway copy of [demo-vault](demo-vault/) for examples. Keep real vault paths, content, Git history, credentials, recovery material and backup details out of the report.

The disclosure contact and vulnerability response policy are pending maintainer review. [Publish-gate question Q-010](docs/questions.md)

## Scope

Report problems that undermine the protections described in the threat model. Examples include failures of release signature or signer verification, accidental approval of security-relevant updates, failures of the Git push and secret-scan guards, dashboard allow-list or read-only violations, loopback and token checks, proposal export of personal data, and encryption or credential-handling failures in backup and restore.

Lares assumes the operating system and unlocked machine are trusted, the vault is outside cloud sync, and full-disk encryption is enabled. The protections cover accidents when an agent uses the normal hooks and CLI. An actively malicious agent, an attacker with access to the unlocked machine, data sent to the agent’s model provider, and forgotten Restic passwords are outside those protections. [Threat model](docs/security/threat-model.md)
