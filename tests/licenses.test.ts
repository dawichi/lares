import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  allowed,
  bunLockPackages,
  checkLicenses,
  type LicenseRecord,
  lockedPackages,
  npmLicense,
  RECORD,
} from "../scripts/check-licenses.ts";

const ROOT = join(import.meta.dir, "..");
const record: LicenseRecord = JSON.parse(readFileSync(RECORD, "utf8"));

test("SPDX expressions: OR needs one allowed branch, AND needs all, WITH needs an allowed exception", () => {
  expect(allowed("MIT")).toBe(true);
  expect(allowed("MIT OR Apache-2.0")).toBe(true);
  expect(allowed("(MIT OR Apache-2.0) AND Unicode-3.0")).toBe(true);
  expect(allowed("MIT/Apache-2.0")).toBe(true);
  expect(allowed("Apache-2.0 WITH LLVM-exception")).toBe(true);
  expect(allowed("MIT OR Apache-2.0 OR LGPL-2.1-or-later")).toBe(true);
  expect(allowed("GPL-3.0-only")).toBe(false);
  expect(allowed("MIT AND GPL-3.0-only")).toBe(false);
  expect(allowed("GPL-2.0 WITH Classpath-exception-2.0")).toBe(false);
  expect(allowed("SSPL-1.0 OR AGPL-3.0")).toBe(false);
  expect(allowed("UNLICENSED")).toBe(false);
  expect(allowed("SEE LICENSE IN LICENSE.txt")).toBe(false);
  expect(allowed("(MIT")).toBe(false);
  expect(allowed("")).toBe(false);
});

test("bun.lock entries are read without workspace packages", () => {
  const lock = `{
  "packages": {
    "@lares/core": ["@lares/core@workspace:template/.lares/app/core"],

    "@scope/pkg": ["@scope/pkg@1.2.3", "", {}, "sha512-x"],

    "yaml": ["yaml@2.9.1", "", { "bin": { "yaml": "bin.mjs" } }, "sha512-y"],
  }
}`;
  expect(bunLockPackages(lock)).toEqual(["@scope/pkg@1.2.3", "yaml@2.9.1"]);
  expect(npmLicense({ license: "MIT" })).toBe("MIT");
  expect(npmLicense({ license: { type: "ISC" } })).toBe("ISC");
  expect(npmLicense({ licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] })).toBe("MIT OR Apache-2.0");
  expect(npmLicense({})).toBeUndefined();
});

test("a missing or incompatible package fails the check", () => {
  const fake: LicenseRecord = { npm: { "a@1.0.0": "MIT", "b@1.0.0": "GPL-3.0-only" }, crates: {} };
  expect(checkLicenses({ npm: ["a@1.0.0", "b@1.0.0", "c@1.0.0"], crates: ["d@0.1.0"] }, fake)).toEqual({
    missing: ["npm:c@1.0.0", "crates:d@0.1.0"],
    disallowed: ["npm:b@1.0.0 (GPL-3.0-only)"],
  });
});

test("every package in bun.lock, the app's bun.lock and Cargo.lock has an MIT-compatible license", () => {
  const locked = lockedPackages(ROOT);
  expect(locked.npm.length).toBeGreaterThan(100);
  expect(locked.crates.length).toBeGreaterThan(100);
  expect(checkLicenses(locked, record)).toEqual({ missing: [], disallowed: [] });
});

/**
 * Offline tamper check: the record agrees with every installed package.json the locks name. Bun installs each
 * package under node_modules/.bun/<name, "/" as "+">@<version>/node_modules/<name>/.
 */
test("the license record matches the installed packages", () => {
  let compared = 0;
  for (const modules of ["node_modules", "template/.lares/app/node_modules"]) {
    for (const [key, license] of Object.entries(record.npm)) {
      const name = key.slice(0, key.lastIndexOf("@"));
      const folder = `${name.replace("/", "+")}@${key.slice(key.lastIndexOf("@") + 1)}`;
      const manifest = join(ROOT, modules, ".bun", folder, "node_modules", name, "package.json");
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, "utf8"));
      expect(`${name}@${pkg.version}`).toBe(key);
      expect(npmLicense(pkg), key).toBe(license);
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(100);
});
