/**
 * The 14-day release-age rule for Rust crates (docs/architecture/dependencies.md). Cargo has no built-in
 * setting, so every crates.io package in the desktop Cargo.lock must be in a committed record of crates.io
 * publish dates (scripts/data/crate-dates.json), and each must have been published at least 14 days before
 * the lockfile last changed.
 *
 *   bun scripts/check-crate-age.ts             offline: the lock against the record (CI and `bun run check`)
 *   bun scripts/check-crate-age.ts --refresh   network: add the lock's missing crates to the record
 *   bun scripts/check-crate-age.ts --sample 20 network: re-fetch 20 random records and compare (CI, tamper check)
 *
 * crates.io's crawler policy: at most one request per second, with a User-Agent. No personal data is sent.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const LOCK = "template/.lares/app/desktop/Cargo.lock";
const RECORD = join(import.meta.dir, "data/crate-dates.json");
/** Security-fix exceptions to the age rule, each with its reason (docs/architecture/dependencies.md). */
const EXCEPTIONS = join(import.meta.dir, "data/crate-age-exceptions.json");
const MIN_AGE_DAYS = 14;
const REGISTRY = "registry+https://github.com/rust-lang/crates.io-index";
const USER_AGENT = "lares-crate-age-check";

export interface LockedCrate {
  readonly name: string;
  readonly version: string;
}

/** crates.io packages in a Cargo.lock (path and git dependencies are skipped). */
export function lockedCrates(lock: string): LockedCrate[] {
  const crates: LockedCrate[] = [];
  for (const block of lock.split("[[package]]").slice(1)) {
    const field = (key: string) => new RegExp(`^${key} = "([^"]+)"`, "m").exec(block)?.[1];
    const name = field("name");
    const version = field("version");
    if (name !== undefined && version !== undefined && field("source") === REGISTRY) crates.push({ name, version });
  }
  return crates;
}

export type Record_ = Readonly<Record<string, string>>;

/** Lock entries missing from the record, and those younger than the rule allows at `lockDate`. */
export function checkAges(
  crates: readonly LockedCrate[],
  record: Record_,
  lockDate: Date,
  exceptions: Record_ = {},
): { missing: string[]; tooNew: string[] } {
  const limit = lockDate.getTime() - MIN_AGE_DAYS * 86_400_000;
  const missing: string[] = [];
  const tooNew: string[] = [];
  for (const { name, version } of crates) {
    const key = `${name}@${version}`;
    const published = record[key];
    if (published === undefined) missing.push(key);
    else if (Date.parse(published) > limit && exceptions[key] === undefined)
      tooNew.push(`${key} (published ${published.slice(0, 10)})`);
  }
  return { missing, tooNew };
}

async function publishedAt(name: string, version: string): Promise<string> {
  const response = await fetch(`https://crates.io/api/v1/crates/${name}/${version}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!response.ok) throw new Error(`crates.io ${name}@${version}: HTTP ${response.status}`);
  const body = (await response.json()) as { version?: { created_at?: string } };
  const created = body.version?.created_at;
  if (created === undefined) throw new Error(`crates.io ${name}@${version}: no created_at`);
  return created;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 1100));

/** The date the lockfile last changed: now if it has uncommitted changes, else its last commit's date. */
function lockDate(): Date {
  const dirty = Bun.spawnSync(["git", "diff", "--quiet", "HEAD", "--", LOCK], { cwd: ROOT }).exitCode !== 0;
  if (dirty) return new Date();
  const out = Bun.spawnSync(["git", "log", "-1", "--format=%cI", "--", LOCK], { cwd: ROOT }).stdout.toString().trim();
  return out === "" ? new Date() : new Date(out);
}

/** The compatibility class Cargo uses for `^version`: major for >=1, minor for 0.x, patch for 0.0.x. */
/** Same instant: crates.io may drop trailing zeros of the fraction (`.041660Z` vs `.04166Z`), so compare times. */
export function sameInstant(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const left = Date.parse(a);
  return !Number.isNaN(left) && left === Date.parse(b) && a.slice(0, 19) === b.slice(0, 19);
}

export function compatibilityKey(version: string): string {
  const [major, minor, patch] = version.split(/[.+-]/);
  if (major !== "0") return major ?? "";
  if (minor !== "0") return `0.${minor}`;
  return `0.0.${patch}`;
}

/** The newest non-yanked, non-prerelease version in the same compatibility class, published before `cutoff`. */
async function compatibleOlder(
  name: string,
  version: string,
  cutoff: number,
): Promise<{ version: string; published: string } | null> {
  const response = await fetch(`https://crates.io/api/v1/crates/${name}/versions?per_page=100`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!response.ok) throw new Error(`crates.io ${name}: HTTP ${response.status}`);
  const body = (await response.json()) as { versions: { num: string; created_at: string; yanked: boolean }[] };
  const key = compatibilityKey(version);
  const candidate = body.versions.find(
    (v) =>
      !v.yanked &&
      !v.num.split("+")[0]?.includes("-") &&
      compatibilityKey(v.num) === key &&
      Date.parse(v.created_at) <= cutoff,
  );
  return candidate === undefined ? null : { version: candidate.num, published: candidate.created_at };
}

async function main(args: readonly string[]): Promise<number> {
  let argv = [...args];
  const record: Record<string, string> = JSON.parse(readFileSync(RECORD, "utf8"));

  if (argv.includes("--fix")) {
    // Pin each too-new crate to the newest semver-compatible release that is old enough, until none is left.
    const cutoff = Date.now() - MIN_AGE_DAYS * 86_400_000;
    for (let round = 0; round < 10; round++) {
      const current = lockedCrates(readFileSync(join(ROOT, LOCK), "utf8"));
      let changed = 0;
      for (const { name, version } of current) {
        const key = `${name}@${version}`;
        record[key] ??= await publishedAt(name, version).finally(pause);
        if (Date.parse(record[key] as string) <= cutoff) continue;
        const older = await compatibleOlder(name, version, cutoff);
        await pause();
        if (older === null) {
          console.error(`✗ ${key}: no compatible release old enough; needs a manual decision`);
          continue;
        }
        const out = Bun.spawnSync(["cargo", "update", "-p", key, "--precise", older.version], {
          cwd: join(ROOT, LOCK, ".."),
          stderr: "pipe",
        });
        if (out.exitCode !== 0) {
          console.error(`✗ ${key} → ${older.version}: ${out.stderr.toString().trim().split("\n").at(-1)}`);
          continue;
        }
        record[`${name}@${older.version}`] = older.published;
        console.log(`  ${key} → ${older.version} (published ${older.published.slice(0, 10)})`);
        changed++;
      }
      if (changed === 0) break;
    }
    writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
    if (!argv.includes("--refresh")) argv = [...argv, "--refresh"];
  }

  if (argv.includes("--refresh")) {
    const crates = lockedCrates(readFileSync(join(ROOT, LOCK), "utf8"));
    const wanted = new Set(crates.map((c) => `${c.name}@${c.version}`));
    let added = 0;
    for (const { name, version } of crates) {
      const key = `${name}@${version}`;
      if (record[key] !== undefined) continue;
      record[key] = await publishedAt(name, version);
      added++;
      await pause();
    }
    // Keep only what the lock uses, sorted, so the record diff follows the lock diff.
    const sorted = Object.fromEntries(
      Object.entries(record)
        .filter(([k]) => wanted.has(k))
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    writeFileSync(RECORD, `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`Recorded ${added} new crate dates (${Object.keys(sorted).length} in the record).`);
  }

  const sampleAt = argv.indexOf("--sample");
  if (sampleAt !== -1) {
    const count = Number(argv[sampleAt + 1] ?? "20");
    const keys = Object.keys(record);
    const picked = [...keys].sort(() => Math.random() - 0.5).slice(0, count);
    for (const key of picked) {
      const at = key.lastIndexOf("@");
      const actual = await publishedAt(key.slice(0, at), key.slice(at + 1));
      if (!sameInstant(actual, record[key])) {
        console.error(`✗ ${key}: recorded ${record[key]}, crates.io says ${actual}`);
        return 1;
      }
      await pause();
    }
    console.log(`✓ ${picked.length} recorded dates match crates.io.`);
  }

  const crates = lockedCrates(readFileSync(join(ROOT, LOCK), "utf8"));
  const date = lockDate();
  const exceptions: Record<string, string> = JSON.parse(readFileSync(EXCEPTIONS, "utf8"));
  const { missing, tooNew } = checkAges(crates, record, date, exceptions);
  for (const key of Object.keys(exceptions)) {
    if (crates.some((c) => `${c.name}@${c.version}` === key)) console.log(`! ${key}: exception, ${exceptions[key]}`);
  }
  if (missing.length > 0) console.error(`✗ Not in the record (run --refresh):\n  ${missing.join("\n  ")}`);
  if (tooNew.length > 0) {
    console.error(
      `✗ Published less than ${MIN_AGE_DAYS} days before the lock changed (${date.toISOString().slice(0, 10)}); pin an older version with \`cargo update -p <crate> --precise <version>\`:\n  ${tooNew.join("\n  ")}`,
    );
  }
  if (missing.length > 0 || tooNew.length > 0) return 1;
  console.log(`✓ ${crates.length} crates, all published at least ${MIN_AGE_DAYS} days before the lock changed.`);
  return 0;
}

if (import.meta.main) process.exit(await main(Bun.argv.slice(2)));
