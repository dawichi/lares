/**
 * The license check of the publish gate (LARES-080): every package in the lockfiles is under a license that is
 * compatible with distributing Lares under MIT (docs/architecture/dependencies.md, "Licenses"). Licenses are read
 * once from the registries into a committed record (scripts/data/licenses.json), so the check itself is offline.
 *
 *   bun scripts/check-licenses.ts            offline: every locked package is in the record, with an allowed license
 *   bun scripts/check-licenses.ts --refresh  network: add the locks' missing packages to the record
 *                                            (npm registry; local Cargo sources under CARGO_HOME, else crates.io)
 *
 * The test (tests/licenses.test.ts) also compares the record with the installed node_modules, offline.
 * crates.io's crawler policy: at most one request per second, with a User-Agent. No personal data is sent.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lockedCrates } from "./check-crate-age.ts";

const ROOT = join(import.meta.dir, "..");
export const BUN_LOCKS = ["bun.lock", "template/.lares/app/bun.lock"] as const;
export const CARGO_LOCK = "template/.lares/app/desktop/Cargo.lock";
export const RECORD = join(import.meta.dir, "data/licenses.json");
const USER_AGENT = "lares-license-check";

/**
 * SPDX identifiers compatible with distributing Lares under MIT. The list is closed on purpose: a new license needs a
 * review and an entry in docs/architecture/dependencies.md ("Licenses"). Permissive licenses need only their notice
 * kept. MPL-2.0 is file-level copyleft: Lares ships source only and uses those files unmodified (lightningcss at build
 * time; cssparser, selectors, dtoa-short and option-ext compiled into the dashboard the user builds). OFL-1.1 covers
 * the bundled fonts (THIRD-PARTY-NOTICES.md).
 */
export const ALLOWED: Readonly<Record<string, string>> = {
  "0BSD": "permissive",
  "Apache-2.0": "permissive",
  "BSD-2-Clause": "permissive",
  "BSD-3-Clause": "permissive",
  "BlueOak-1.0.0": "permissive",
  "CC0-1.0": "public-domain dedication",
  ISC: "permissive",
  MIT: "permissive",
  "MIT-0": "permissive, no attribution",
  "MPL-2.0": "file-level copyleft; files used unmodified, source only",
  "OFL-1.1": "fonts; bundled unmodified with their notice",
  "Unicode-3.0": "permissive data license",
  Unlicense: "public-domain dedication",
  Zlib: "permissive",
};
/** SPDX exceptions that only add permissions. */
export const ALLOWED_EXCEPTIONS = new Set(["LLVM-exception"]);

/**
 * Whether an SPDX expression can be satisfied with allowed licenses: `OR` needs one branch, `AND` needs all,
 * `X WITH e` needs X and the exception. Legacy Cargo `A/B` means `A OR B`. Anything unparseable is not allowed.
 */
export function allowed(expression: string): boolean {
  const tokens = expression
    .replaceAll("/", " OR ")
    .replaceAll("(", " ( ")
    .replaceAll(")", " ) ")
    .split(/\s+/)
    .filter((t) => t !== "");
  let at = 0;
  const peek = () => tokens[at];
  const fail = (): never => {
    throw new Error(`bad SPDX expression: ${expression}`);
  };
  const atom = (): boolean => {
    const token = tokens[at++] ?? fail();
    if (token === "(") {
      const value = or();
      if (tokens[at++] !== ")") fail();
      return value;
    }
    if (["AND", "OR", "WITH", ")"].includes(token)) fail();
    const id = token.replace(/\+$/, "");
    if (peek() === "WITH") {
      at++;
      const exception = tokens[at++] ?? fail();
      return ALLOWED[id] !== undefined && ALLOWED_EXCEPTIONS.has(exception);
    }
    return ALLOWED[id] !== undefined;
  };
  const and = (): boolean => {
    let value = atom();
    while (peek() === "AND") {
      at++;
      value = atom() && value;
    }
    return value;
  };
  const or = (): boolean => {
    let value = and();
    while (peek() === "OR") {
      at++;
      value = and() || value;
    }
    return value;
  };
  try {
    const value = or();
    return at === tokens.length && value;
  } catch {
    return false;
  }
}

/** npm packages (`name@version`) in a bun.lock; workspace packages are skipped. */
export function bunLockPackages(lock: string): string[] {
  const packages = lock.slice(lock.indexOf('"packages"'));
  const found = new Set<string>();
  for (const match of packages.matchAll(/^\s{4}"[^"]+": \["((?:@[^@"/]+\/)?[^@"]+)@([^"]+)"/gm)) {
    const [, name, version] = match;
    if (name !== undefined && version !== undefined && !version.startsWith("workspace:"))
      found.add(`${name}@${version}`);
  }
  return [...found].sort();
}

export interface LicenseRecord {
  npm: Record<string, string>;
  crates: Record<string, string>;
}

export function lockedPackages(root = ROOT): { npm: string[]; crates: string[] } {
  const npm = new Set<string>();
  for (const lock of BUN_LOCKS) for (const key of bunLockPackages(readFileSync(join(root, lock), "utf8"))) npm.add(key);
  const crates = lockedCrates(readFileSync(join(root, CARGO_LOCK), "utf8")).map((c) => `${c.name}@${c.version}`);
  return { npm: [...npm].sort(), crates: [...new Set(crates)].sort() };
}

/** Locked packages missing from the record, and those whose recorded license is not allowed. */
export function checkLicenses(
  locked: { npm: readonly string[]; crates: readonly string[] },
  record: LicenseRecord,
): { missing: string[]; disallowed: string[] } {
  const missing: string[] = [];
  const disallowed: string[] = [];
  for (const kind of ["npm", "crates"] as const) {
    for (const key of locked[kind]) {
      const license = record[kind][key];
      if (license === undefined) missing.push(`${kind}:${key}`);
      else if (!allowed(license)) disallowed.push(`${kind}:${key} (${license})`);
    }
  }
  return { missing, disallowed };
}

/** The license field of an npm package.json (SPDX string, legacy object or `licenses` array). */
export function npmLicense(manifest: { license?: unknown; licenses?: unknown }): string | undefined {
  const { license, licenses } = manifest;
  if (typeof license === "string") return license;
  if (typeof license === "object" && license !== null && "type" in license) return String(license.type);
  if (Array.isArray(licenses))
    return licenses.map((l: { type?: unknown }) => String(l.type)).join(licenses.length > 1 ? " OR " : "");
  return undefined;
}

const split = (key: string) => {
  const at = key.lastIndexOf("@");
  return { name: key.slice(0, at), version: key.slice(at + 1) };
};

async function npmRegistryLicense(key: string): Promise<string> {
  const { name, version } = split(key);
  const response = await fetch(`https://registry.npmjs.org/${name}/${version}`);
  if (!response.ok) throw new Error(`npm ${key}: HTTP ${response.status}`);
  const license = npmLicense((await response.json()) as { license?: unknown });
  if (license === undefined) throw new Error(`npm ${key}: no license field; needs a manual decision`);
  return license;
}

/** The `license` of a crate from the local Cargo sources (CARGO_HOME), if they are there. */
function localCrateLicense(key: string): string | undefined {
  const home = process.env["CARGO_HOME"];
  if (home === undefined) return undefined;
  const src = join(home, "registry/src");
  if (!existsSync(src)) return undefined;
  const { name, version } = split(key);
  for (const index of readdirSync(src)) {
    const toml = join(src, index, `${name}-${version}`, "Cargo.toml");
    if (existsSync(toml)) return /^license\s*=\s*"([^"]+)"/m.exec(readFileSync(toml, "utf8"))?.[1];
  }
  return undefined;
}

async function crateLicense(key: string): Promise<string> {
  const local = localCrateLicense(key);
  if (local !== undefined) return local;
  const { name, version } = split(key);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const response = await fetch(`https://crates.io/api/v1/crates/${name}/${version}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!response.ok) throw new Error(`crates.io ${key}: HTTP ${response.status}`);
  const license = ((await response.json()) as { version?: { license?: string | null } }).version?.license;
  if (license == null) throw new Error(`crates.io ${key}: no license field; needs a manual decision`);
  return license;
}

const sorted = (record: Record<string, string>, wanted: readonly string[]) =>
  Object.fromEntries(
    Object.entries(record)
      .filter(([k]) => wanted.includes(k))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

async function main(args: readonly string[]): Promise<number> {
  const record: LicenseRecord = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : { npm: {}, crates: {} };
  const locked = lockedPackages();

  if (args.includes("--refresh")) {
    let added = 0;
    for (const key of locked.npm) {
      if (record.npm[key] !== undefined) continue;
      record.npm[key] = await npmRegistryLicense(key);
      added++;
    }
    for (const key of locked.crates) {
      if (record.crates[key] !== undefined) continue;
      record.crates[key] = await crateLicense(key);
      added++;
    }
    const next = { npm: sorted(record.npm, locked.npm), crates: sorted(record.crates, locked.crates) };
    writeFileSync(RECORD, `${JSON.stringify(next, null, 2)}\n`);
    record.npm = next.npm;
    record.crates = next.crates;
    console.log(`Recorded ${added} new licenses.`);
  }

  const { missing, disallowed } = checkLicenses(locked, record);
  if (missing.length > 0) console.error(`✗ Not in the license record (run --refresh):\n  ${missing.join("\n  ")}`);
  if (disallowed.length > 0)
    console.error(`✗ License not compatible with MIT distribution:\n  ${disallowed.join("\n  ")}`);
  if (missing.length > 0 || disallowed.length > 0) return 1;
  console.log(`✓ ${locked.npm.length} npm packages and ${locked.crates.length} crates have MIT-compatible licenses.`);
  return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
