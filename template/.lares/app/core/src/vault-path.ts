/**
 * Vault-relative paths. Core only ever sees normalized, POSIX-style, vault-relative paths;
 * conversion from OS paths happens here, driven by an explicit path style (never the host OS).
 */

declare const vaultPathBrand: unique symbol;

/** A normalized vault-relative path: POSIX separators, no `.`/`..` segments, no leading slash. */
export type VaultPath = string & { readonly [vaultPathBrand]: true };

export type PathStyle = "posix" | "win32";

export type PathResult =
  | { readonly ok: true; readonly path: VaultPath }
  | { readonly ok: false; readonly reason: string };

const WIN_DRIVE = /^[a-zA-Z]:/;

function fail(reason: string): PathResult {
  return { ok: false, reason };
}

/**
 * Normalizes a vault-relative path. With `win32` style, backslashes are separators too.
 * Rejects absolute paths, drive letters, UNC paths, NUL bytes, and anything escaping the vault.
 */
export function toVaultPath(raw: string, style: PathStyle = "posix"): PathResult {
  if (raw.includes("\0")) return fail("path contains a NUL byte");
  const unified = style === "win32" ? raw.replaceAll("\\", "/") : raw;
  if (unified.startsWith("/")) return fail("path is absolute");
  if (style === "win32" && WIN_DRIVE.test(unified)) return fail("path has a drive letter");
  const segments: string[] = [];
  for (const segment of unified.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return fail("path escapes the vault");
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  if (segments.length === 0) return fail("path is empty");
  return { ok: true, path: segments.join("/") as VaultPath };
}

/** Like {@link toVaultPath} but throws; for trusted literals (tests, fixed framework paths). */
export function vaultPath(raw: string): VaultPath {
  const result = toVaultPath(raw);
  if (!result.ok) throw new Error(`Invalid vault path "${raw}": ${result.reason}`);
  return result.path;
}

/**
 * Converts an absolute OS path to a vault-relative path, given the vault root in the same style.
 * Comparison is case-insensitive for win32. Returns an error for paths outside the root.
 */
export function relativeToVault(absolute: string, root: string, style: PathStyle): PathResult {
  const norm = (p: string) => {
    const unified = style === "win32" ? p.replaceAll("\\", "/") : p;
    return unified.replace(/\/+$/, "");
  };
  const abs = norm(absolute);
  const base = norm(root);
  const same =
    style === "win32"
      ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
      : (a: string, b: string) => a === b;
  const prefix = abs.slice(0, base.length);
  if (!same(prefix, base) || abs.charAt(base.length) !== "/") return fail("path is outside the vault");
  return toVaultPath(abs.slice(base.length + 1), style);
}
