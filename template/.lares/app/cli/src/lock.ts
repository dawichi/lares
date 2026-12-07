/**
 * `upstream.lock` at the CLI edge (LARES-033): platform SHA-256, the lock writer and the integrity probe.
 *
 * `writeUpstreamLock` may be called only from the /setup, /upgrade and /reset-app code paths (ADR 0010);
 * a test enforces the allowed callers.
 */
import { type Dirent, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildLock,
  CUSTOM_PATH,
  checkIntegrity,
  customizedPaths,
  EXECUTABLE_ROOTS,
  hashFile,
  isLockable,
  LOCK_PATH,
  parseLock,
  type SafetyFinding,
  type Sha256,
  safetyFinding,
  serializeLock,
  type UpstreamRef,
} from "@lares/core";

export const sha256: Sha256 = (text) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** Writes `.lares/upstream.lock` from the upstream contents of the installed files. */
export function writeUpstreamLock(
  vault: string,
  upstream: UpstreamRef,
  upstreamFiles: ReadonlyMap<string, string>,
): void {
  writeFileSync(join(vault, LOCK_PATH), serializeLock(buildLock(upstream, upstreamFiles, sha256)));
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Files under a root (following a symlinked root, skipping node_modules), as vault-relative paths. */
function listFiles(vault: string, root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(vault, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules") continue;
      const path = `${rel}${entry.name}`;
      if (entry.isDirectory()) walk(`${path}/`);
      else if (entry.isFile()) out.push(path);
    }
  };
  walk(root);
  return out;
}

/** Integrity findings for a vault: missing or unreadable lock, and changes to framework code. */
export function integrityFindings(vault: string): SafetyFinding[] {
  const text = readOrNull(join(vault, LOCK_PATH));
  if (text === null) {
    return [
      safetyFinding(
        "safety.lock-missing",
        "No .lares/upstream.lock: this vault was not installed by /setup, so framework changes can't be detected.",
      ),
    ];
  }
  const parsed = parseLock(text);
  if (!parsed.ok) return [safetyFinding("safety.lock-invalid", `upstream.lock can't be read: ${parsed.message}`)];
  const current = new Map<string, string | null>();
  for (const path of parsed.lock.files.keys()) {
    const file = readOrNull(join(vault, ...path.split("/")));
    current.set(path, file === null ? null : hashFile(file, sha256));
  }
  return checkIntegrity({
    lock: parsed.lock,
    current,
    executableFiles: EXECUTABLE_ROOTS.flatMap((root) =>
      existsSync(join(vault, root)) ? listFiles(vault, root) : [],
    ).filter(isLockable),
    custom: customizedPaths(readOrNull(join(vault, CUSTOM_PATH))),
  });
}
