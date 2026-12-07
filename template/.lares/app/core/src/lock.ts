/**
 * `upstream.lock` (ADR 0010, LARES-033): which upstream release a vault came from and the SHA-256 of every
 * upstream file it installed, LF-normalized so a CRLF checkout hashes like an LF one. Hashes always describe
 * upstream content, never local edits. Pure: the edge supplies the hash function (platform crypto, SEC-010).
 *
 * Only /setup, /upgrade and /reset-app write the lock.
 */
import { type SafetyFinding, safetyFinding } from "./safety/findings.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const LOCK_PATH = ".lares/upstream.lock";
export const CUSTOM_PATH = ".lares/app/CUSTOM.md";

/** Hex SHA-256 of a string's UTF-8 bytes, provided by the edge. */
export type Sha256 = (text: string) => string;

export interface UpstreamRef {
  readonly repository: string;
  readonly tag: string;
  readonly commit: string;
}

export interface UpstreamLock {
  readonly upstream: UpstreamRef;
  /** Vault-relative path → `sha256:<hex>` of the upstream content. */
  readonly files: ReadonlyMap<string, string>;
}

/** Code that runs automatically: changes here are errors unless declared in CUSTOM.md. */
export const EXECUTABLE_ROOTS = [".lares/app/", ".lares/hooks/", ".lares/bin/", ".lares/adapters/"] as const;

/** Vault-local files that are never locked, even under a locked root. */
const UNLOCKED = [LOCK_PATH, CUSTOM_PATH, ".lares/manifest.yaml", ".lares/CHANGES.md"];

export function isExecutablePath(path: string): boolean {
  return EXECUTABLE_ROOTS.some((root) => path.startsWith(root));
}

/** Build output of the desktop app (LARES-040): built in the vault, never copied, locked or backed up. */
export const BUILD_OUTPUT_DIRS = [".lares/app/desktop/target", ".lares/app/desktop/ui/dist"] as const;

/** Installed dependencies (`node_modules` anywhere) or build output, by vault-relative path. */
export function isInstalledOrBuilt(path: string): boolean {
  return (
    path.split("/").includes("node_modules") || BUILD_OUTPUT_DIRS.some((d) => path === d || path.startsWith(`${d}/`))
  );
}

/** True for files that may appear in a lock (never vault-local state, installed dependencies or build output). */
export function isLockable(path: string): boolean {
  if (UNLOCKED.includes(path) || path.startsWith(".lares/state/")) return false;
  return !isInstalledOrBuilt(path);
}

/** Line endings normalized to LF before hashing (a leading BOM is content and is kept). */
export function normalizeForHash(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function hashFile(text: string, sha256: Sha256): string {
  return `sha256:${sha256(normalizeForHash(text))}`;
}

/** Builds a lock from upstream file contents (path → text). */
export function buildLock(upstream: UpstreamRef, files: ReadonlyMap<string, string>, sha256: Sha256): UpstreamLock {
  const entries = [...files]
    .filter(([path]) => isLockable(path))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, text]) => [path, hashFile(text, sha256)] as const);
  return { upstream, files: new Map(entries) };
}

/** Deterministic YAML (keys quoted as JSON strings, which YAML accepts). */
export function serializeLock(lock: UpstreamLock): string {
  const q = (s: string) => JSON.stringify(s);
  const lines = [
    "# Written only by /setup, /upgrade and /reset-app (ADR 0010). Do not edit.",
    "upstream:",
    `  repository: ${q(lock.upstream.repository)}`,
    `  tag: ${q(lock.upstream.tag)}`,
    `  commit: ${q(lock.upstream.commit)}`,
    lock.files.size === 0 ? "files: {}" : "files:",
    ...[...lock.files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, hash]) => `  ${q(path)}: ${q(hash)}`),
  ];
  return `${lines.join("\n")}\n`;
}

export function parseLock(text: string): { ok: true; lock: UpstreamLock } | { ok: false; message: string } {
  const parsed = parseYamlMapping(text);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const upstream = parsed.value["upstream"] as Record<string, unknown> | undefined;
  const files = parsed.value["files"] as Record<string, unknown> | undefined;
  const ref = ["repository", "tag", "commit"].map((k) => upstream?.[k]);
  if (!ref.every((v) => typeof v === "string" && v !== ""))
    return { ok: false, message: "upstream needs repository, tag and commit" };
  if (typeof files !== "object" || files === null) return { ok: false, message: "files must be a mapping" };
  const entries: [string, string][] = [];
  for (const [path, hash] of Object.entries(files)) {
    if (typeof hash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(hash))
      return { ok: false, message: `bad hash for ${path}` };
    entries.push([path, hash]);
  }
  const [repository, tag, commit] = ref as [string, string, string];
  return { ok: true, lock: { upstream: { repository, tag, commit }, files: new Map(entries) } };
}

/** Paths declared as local customizations: every backtick-quoted `.lares/…` file path in CUSTOM.md. */
export function customizedPaths(customMd: string | null): Set<string> {
  const out = new Set<string>();
  for (const match of (customMd ?? "").matchAll(/`(\.lares\/[^`\s]+)`/g)) {
    const path = match[1] as string;
    if (!path.endsWith("/")) out.add(path); // folders name a scope, not a file
  }
  return out;
}

export interface IntegrityInput {
  readonly lock: UpstreamLock;
  /** Current hash of each locked path, or null when the file is missing. */
  readonly current: ReadonlyMap<string, string | null>;
  /** Files present under the executable roots (to find additions). */
  readonly executableFiles: readonly string[];
  readonly custom: ReadonlySet<string>;
}

/**
 * Integrity of the framework against the lock. Code that runs (EXECUTABLE_ROOTS): a modified, missing or added
 * file is an error, or a warning when CUSTOM.md declares it. Other upstream files (schemas, module README and
 * AGENTS.md): user edits are legitimate and merged on upgrade, so only a missing file is reported (a warning).
 */
export function checkIntegrity(input: IntegrityInput): SafetyFinding[] {
  const findings: SafetyFinding[] = [];
  for (const [path, expected] of input.lock.files) {
    const actual = input.current.get(path) ?? null;
    const executable = isExecutablePath(path);
    if (actual === null) {
      findings.push(
        executable && !input.custom.has(path)
          ? safetyFinding(
              "safety.framework-missing",
              "A framework file from upstream.lock is missing. Restore it with /reset-app.",
              path,
            )
          : safetyFinding("safety.framework-customized", "An upstream file was removed locally.", path),
      );
    } else if (actual !== expected && executable) {
      findings.push(
        input.custom.has(path)
          ? safetyFinding("safety.framework-customized", "Locally customized (declared in .lares/app/CUSTOM.md).", path)
          : safetyFinding(
              "safety.framework-modified",
              "Framework code differs from upstream.lock and is not declared in .lares/app/CUSTOM.md. Declare the change there, or restore it with /reset-app.",
              path,
            ),
      );
    }
  }
  for (const path of input.executableFiles) {
    if (input.lock.files.has(path) || !isLockable(path)) continue;
    findings.push(
      input.custom.has(path)
        ? safetyFinding("safety.framework-customized", "Local addition (declared in .lares/app/CUSTOM.md).", path)
        : safetyFinding(
            "safety.framework-added",
            "A file was added to framework code but is not in upstream.lock or .lares/app/CUSTOM.md.",
            path,
          ),
    );
  }
  return findings;
}
