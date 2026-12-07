/** Absolute host-path helpers for the safety classifiers (pure; no `path` module, ADR 0007). */
export type Platform = "darwin" | "linux" | "win32";

/** Forward slashes, no trailing slash; lower-cased on Windows (case-insensitive file systems). */
export function normalizeAbsolute(path: string, platform: Platform): string {
  let p = platform === "win32" ? path.replaceAll("\\", "/").toLowerCase() : path;
  while (p.length > 1 && p.endsWith("/") && !/^[a-z]:\/$/.test(p)) p = p.slice(0, -1);
  return p;
}

/** True when `path` is `dir` or inside it (segment boundary aware). */
export function isWithin(path: string, dir: string, platform: Platform): boolean {
  const p = normalizeAbsolute(path, platform);
  const d = normalizeAbsolute(dir, platform);
  if (d === "") return false;
  return p === d || p.startsWith(d.endsWith("/") ? d : `${d}/`);
}

/** `path` and each of its ancestors, deepest first, in normalized form. */
export function ancestors(path: string, platform: Platform): string[] {
  const out: string[] = [];
  let p = normalizeAbsolute(path, platform);
  for (;;) {
    out.push(p);
    const slash = p.lastIndexOf("/");
    if (slash <= 0) {
      if (p !== "/" && slash === 0) out.push("/");
      break;
    }
    const parent = p.slice(0, slash);
    if (/^[a-z]:$/.test(parent)) {
      out.push(`${parent}/`);
      break;
    }
    p = parent;
  }
  return out;
}
