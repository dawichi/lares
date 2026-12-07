/**
 * Minimal semantic versions for module compatibility (`module.yaml` `lares:`). Ranges are space-separated
 * comparators that must all hold, e.g. ">=0.1.0 <0.2.0". A prerelease sorts before its release.
 */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function compareVersions(a: string, b: string): number | null {
  const ma = VERSION.exec(a);
  const mb = VERSION.exec(b);
  if (ma === null || mb === null) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(ma[i]) - Number(mb[i]);
    if (d !== 0) return Math.sign(d);
  }
  const pa = ma[4];
  const pb = mb[4];
  if (pa === pb) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  return pa < pb ? -1 : 1;
}

/** True when `version` satisfies every comparator of `range`; null when either is malformed. */
export function satisfies(version: string, range: string): boolean | null {
  for (const comparator of range.trim().split(/\s+/)) {
    const match = /^(>=|<=|>|<|=)?(.+)$/.exec(comparator);
    const cmp = match === null ? null : compareVersions(version, match[2] ?? "");
    if (match === null || cmp === null) return null;
    const op = match[1] ?? "=";
    const ok =
      op === ">=" ? cmp >= 0 : op === "<=" ? cmp <= 0 : op === ">" ? cmp > 0 : op === "<" ? cmp < 0 : cmp === 0;
    if (!ok) return false;
  }
  return true;
}
