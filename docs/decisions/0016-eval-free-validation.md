# ADR 0016: Eval-free schema validation so core runs under a strict CSP

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
The core runs inside the Tauri webview, whose CSP forbids `eval`/`new Function` (part of [0005](0005-tauri-desktop-with-hardened-web-fallback.md)). Popular JSON Schema validators (e.g. Ajv) generate code at runtime. Vault schemas are user data loaded at runtime, so build-time precompilation is not possible.

## Decision
Core MUST use an interpreting (eval-free) JSON Schema validator, and Vega MUST use its CSP-safe expression interpreter. The Frictionless subset validator is implemented in core. The specific library is chosen in LARES-004 (Q-012) against the draft 2020-12 test suite subset Lares needs.

## Consequences
Possibly slower validation, which is acceptable at personal-vault scale. A CSP test in the desktop app ensures nothing reintroduces `unsafe-eval`.

## Related

- [Q-012](../questions.md) outcome (2026-12-07): `@cfworker/json-schema`, pinned exactly to 4.1.6. The comparison and rationale are in [dependencies](../architecture/dependencies.md). A permanent runtime CSP test (`core/test/csp.test.ts`) blocks `Function`/`eval` while validating.

## Alternatives considered
Allowing `unsafe-eval` in the CSP (weakens the main renderer defense); validating only in the CLI (breaks "valid for one, valid for all").
