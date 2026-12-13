/**
 * Minimal semantic versions for module compatibility (`module.yaml` `lares:`), release tags and tool versions.
 * Ranges are space-separated comparators that must all hold, e.g. ">=0.1.0 <0.2.0-0". Precedence follows
 * SemVer 2.0.0 §11: a prerelease sorts before its release, and prerelease identifiers compare one by one
 * (numbers numerically and below text, text in ASCII order, a shorter list first). Build metadata (`+…`) is
 * accepted and ignored.
 */
const VERSION =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC = /^\d+$/;

function comparePrerelease(a: string, b: string): number {
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i] as string;
    const y = pb[i] as string;
    if (x === y) continue;
    const nx = NUMERIC.test(x);
    const ny = NUMERIC.test(y);
    if (nx && ny) return Math.sign(Number(x) - Number(y)) || (x.length < y.length ? -1 : 1);
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return Math.sign(pa.length - pb.length);
}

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
  return comparePrerelease(pa, pb);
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
