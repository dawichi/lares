# ADR 0004: Data never leaves the machine unencrypted

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
The vault holds high-sensitivity personal and financial data in plain text (required by [0001](0001-plain-text-vault-no-database.md)). The realistic leak vectors are lost devices, cloud-provider breaches, accidental Git pushes and accidental cloud sync, more than an attacker on an unlocked machine.

## Decision
- At-rest protection is **OS full-disk encryption**. There are no encrypted containers and no per-file encryption. `lares doctor` checks it where possible and warns when it can't confirm it.
- The vault MUST NOT have a Git remote and MUST NOT be inside a cloud-synced folder. `lares doctor` **fails** on either.
- Data leaves the machine only through **Restic** (encrypted), to N configured targets, including any local backup copy. Restic passwords are kept in a password manager and on paper, never in the same account as a backup.
- A written threat model ([threat model](../security/threat-model.md)) states what is and isn't protected, including that content read by the user's agent goes to that agent's model provider.

## Consequences
- Agents and the dashboard read plain files with no unlock step.
- Platform adapters must detect FDE status and synced folders on macOS, Linux and Windows.
- Backup tooling (Restic, schedulers, credential-store access) is part of `/setup`.

## Alternatives considered
- **Encrypted container (sparsebundle, VeraCrypt):** mount friction, and the vault is invisible to agents while unmounted.
- **Per-file encryption (age/sops) of sensitive areas:** breaks plain-text access for agents and the dashboard.
- **Private Git remote:** convenient sync, but it puts plaintext on a third-party server.
