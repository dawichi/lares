/**
 * Immutable sources (docs/security/platform-checks.md): a committed file under `sources/`, outside
 * `_drop/`, must never be modified, deleted, renamed or change type.
 */
const CHANGED = new Set(["M", "D", "T"]);

/**
 * Parses NUL-separated `--name-status --no-renames -z` output (from `git log --format=` or `git diff HEAD`)
 * and returns the protected source paths that changed, sorted and unique.
 */
export function changedSources(output: string): string[] {
  const tokens = output.split("\0").filter((t) => t !== "");
  const found = new Set<string>();
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const status = tokens[i] ?? "";
    const path = tokens[i + 1] ?? "";
    if (CHANGED.has(status.charAt(0)) && isProtectedSource(path)) found.add(path);
  }
  return [...found].sort();
}

export function isProtectedSource(path: string): boolean {
  return path.startsWith("sources/") && !path.startsWith("sources/_drop/");
}
