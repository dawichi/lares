# Secret Scan (Q-017)

**Status:** Rule set proposed by the implementer for [Q-017](../questions.md) and implemented in LARES-013 (`core/src/secrets.ts`, used by `lares hook pre-write` and by the Git `pre-commit` hook). The fixtures in [`fixtures/secrets/`](../../fixtures/secrets/) are its executable form: every true positive must be found, and no false positive may be. A change to a rule starts with a fixture.

The scan stops **secrets and full financial identifiers** from being written into a vault by accident. It runs in two places with the same rules:

- **before a write**, in `lares hook pre-write` (agents with a native adapter);
- **at commit time**, on the lines the staged diff adds, in the Git `pre-commit` hook (every agent and the user).

Like every hook, it is accident protection, not a sandbox (see the [threat model](threat-model.md)).

## Policy: references, not secrets

A vault stores **references** to secrets, never the secrets: "card ending in 1234", "`ES91 …1332`", "in the password manager", `op://Personal/bank/password`. Masked forms never match a rule, because every rule needs the complete value. That includes checksums.

**There is no inline suppression in v1.** A marker that silences the scan can be written by an agent as easily as the secret itself, so it would defeat the purpose. A false positive is resolved by rewording the text into a reference, or by fixing the rule with a new fixture upstream.

## Rules

| Rule | Detects | Precision controls |
|---|---|---|
| `secret.private-key` | PEM/OpenSSH/PGP private key headers: `-----BEGIN [type ]PRIVATE KEY-----`, `-----BEGIN PGP PRIVATE KEY BLOCK-----` | Exact header |
| `secret.token` | Issuer-prefixed credentials: GitHub (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), GitLab (`glpat-`), Anthropic (`sk-ant-`), OpenAI (`sk-`, `sk-proj-`), AWS access key IDs (`AKIA`, `ASIA`), Slack (`xoxb-`, `xoxp-`, …), Stripe live keys (`sk_live_`, `rk_live_`), Google API keys (`AIza`), npm (`npm_`), JSON Web Tokens (`eyJ…​.eyJ…​.…`) | Issuer prefix plus the issuer's length and alphabet. Word boundaries on both sides |
| `secret.iban` | A full IBAN, with or without spaces | A known country code, that country's exact length, and the ISO 13616 mod-97 checksum |
| `secret.card-number` | A full payment card number (13–19 digits, optionally grouped with spaces or dashes) | Luhn checksum, a known issuer prefix and length (Visa, Mastercard, Amex, Discover, JCB, UnionPay, Diners), and whole digit groups. Within a longer sequence separated by spaces or dashes, each group in the candidate must have at least three digits |
| `secret.password-assignment` | `password`, `passwd`, `pwd`, `passphrase`, `passcode`, `secret`, `api key`, `access token`, `auth token`, `client secret` (any case, `_`/`-`/space separators) followed by `:` or `=` and a value; and `pin` followed by 4–8 digits | The value must be **one token** of at least 6 characters, mixing at least two of lowercase, uppercase, digits and symbols. Values that are references are ignored: masks (`****`, `•••`, `xxx`), placeholders (`<…>`, `[…]`, `TBD`, `TODO`, `none`, `n/a`, `redacted`, `changeme`), booleans, environment references (`$VAR`, `${VAR}`, `env:…`), URLs and secret-manager URIs (`…://…`), and paths (`/…`, `~/…`, `./…`) |

## Where the rules apply

| Path | Rules |
|---|---|
| `.lares/app/**` | None: framework code is pinned by `upstream.lock`, and its tests describe secrets. To keep this exclusion from becoming a hiding place, `lares hook pre-write` denies agent writes under `.lares/app/`, which only `lares upgrade` changes. A write made through the shell or by a user is caught by `lares doctor` and the pre-commit hook as `safety.framework-modified` or `safety.framework-added` (integrity against `upstream.lock`, LARES-033), unless declared in `.lares/app/CUSTOM.md` |
| `sources/**` | `secret.private-key` and `secret.token` only. Raw bank exports legitimately contain account numbers and are protected like the rest of the vault (FDE, no remote, Restic) |
| Everything else | All rules |

Files containing a NUL byte are treated as binary and are not scanned.

## Findings

A finding has the rule, the vault-relative path, the 1-based line and column, and a **redacted** hint: the first two characters and the length, for example `ES•• (24 characters)`. The secret itself is never printed, logged or stored.

## Known limits

- A **multi-word passphrase** (`password: correct horse battery staple`) is not matched by `password-assignment`, which needs one token so that references like "in the password manager" are ignored.
- A password written **without a key** (`hunter2` alone) or **in a table cell** (`| password | hunter2 |`) is not detected.
- **Issuers not in the list** are not detected. New prefixes are added with fixtures.
- **Account numbers in national formats** (not IBAN) are not detected: they have no reliable checksum or structure.
- A 13–19 digit reference number that happens to pass Luhn and carry an issuer prefix is reported. Reword it ("ref. …2938") or move raw exports to `sources/`.
