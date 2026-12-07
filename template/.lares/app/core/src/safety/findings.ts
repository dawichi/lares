/**
 * Safety findings: vault-level problems found by `lares doctor` (ADR 0004, ADR 0009).
 * Rules: docs/security/platform-checks.md (Q-013). Codes are stable; never rename or reuse one.
 */
export const SAFETY_CODES = {
  "safety.git-unavailable": "git cannot be run",
  "safety.not-git-root": "The vault is not the root of its own Git work tree",
  "safety.git-remote": "The vault repository has a remote (it must never have one)",
  "safety.hooks-not-installed": "core.hooksPath is not .lares/hooks, or a required hook is missing",
  "safety.bun-version": "The running Bun differs from the version pinned in manifest.yaml",
  "safety.source-modified": "A committed file under sources/ (outside _drop/) was modified, deleted or renamed",
  "safety.synced-folder": "The vault is inside a cloud-synced folder or on a network filesystem",
  "safety.sync-unknown": "The vault may be in a synced location that can't be confirmed (warning)",
  "safety.fde-off": "Full-disk encryption is off, suspended or not yet active (warning)",
  "safety.fde-unknown": "Full-disk encryption status can't be determined (warning)",
} as const;

export type SafetyCode = keyof typeof SAFETY_CODES;

export interface SafetyFinding {
  readonly code: SafetyCode;
  readonly severity: "error" | "warning";
  readonly message: string;
  /** Vault-relative path the finding is about, when there is one. */
  readonly path?: string;
}

const WARNINGS: ReadonlySet<SafetyCode> = new Set(["safety.sync-unknown", "safety.fde-off", "safety.fde-unknown"]);

export function safetyFinding(code: SafetyCode, message: string, path?: string): SafetyFinding {
  return {
    code,
    severity: WARNINGS.has(code) ? "warning" : "error",
    message,
    ...(path !== undefined ? { path } : {}),
  };
}
