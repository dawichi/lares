/**
 * The stock modules across a minor-series upgrade, offline: what scripts/e2e-upgrade.ts checks on a real vault
 * (customised module files survive the merge and take the release's range; a pinned module stops the plan) on the
 * real module packages, and the rehearsal's own helpers (scripts/e2e-upgrade-modules.ts).
 */
import { afterEach, expect, test } from "bun:test";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  moduleFile,
  moduleProblems,
  moduleRange,
  OWNER_NOTE,
  ownerFiles,
  pinnedRange,
  pinRange,
  rangeExpectations,
  STOCK_MODULES,
  withoutOwnerNotes,
} from "../scripts/e2e-upgrade-modules.ts";
import { writeUpstreamLock } from "../template/.lares/app/cli/src/lock.ts";
import { ReleaseCache, releaseFramework } from "../template/.lares/app/cli/src/release.ts";
import { releaseRoots, upgradeChanges } from "../template/.lares/app/cli/src/upgrade.ts";
import { CORE_VERSION, satisfies } from "../template/.lares/app/core/src/index.ts";
import { cleanupEvolutionFixtures, evolutionFixture, NEXT, OLD, write } from "./evolution-fixture.ts";

afterEach(cleanupEvolutionFixtures);

const REPO = join(import.meta.dir, "..");
const real = (module: string, file = "module.yaml") => readFileSync(join(REPO, "modules", module, file), "utf8");
// The series this checkout releases, and its neighbours. Derived from CORE_VERSION so a version bump moves them, while
// the shipped module files still have to follow.
const MINOR = Number(CORE_VERSION.split(".")[1]);
const PREVIOUS = `0.${MINOR - 1}.4`;
const SERIES = `0.${MINOR}.0`;
const NEXT_SERIES = `0.${MINOR + 1}.0`;
const BOUND = `<${NEXT_SERIES}-0`;
const OLD_BOUND = `<${SERIES}-0`;
/** The descriptor as the previous series shipped it. */
const previousDescriptor = (name: string) => real(name).replace(BOUND, OLD_BOUND);
const manifestFor = (lares: string) =>
  `lares: ${lares}\nmodules:\n${STOCK_MODULES.map((name) => `  - name: ${name}\n    version: 0.1.0\n    source: upstream\n`).join("")}`;
const descriptors = (edit: (text: string) => string = (text) => text) =>
  Object.fromEntries(STOCK_MODULES.map((name) => [name, edit(real(name))]));

test("the shipped stock modules fit the previous and current series, and stop before the next", () => {
  // A vault still on the previous series only has to be admitted: the series edges are what an upgraded vault needs.
  expect(moduleProblems({ manifest: manifestFor(PREVIOUS), modules: descriptors() })).toEqual([]);
  for (const lares of [`${SERIES}-beta`, SERIES, CORE_VERSION, `0.${MINOR}.9`])
    expect(
      moduleProblems({ manifest: manifestFor(lares), modules: descriptors(), expect: rangeExpectations(lares) }),
    ).toEqual([]);
  const beyond = moduleProblems({ manifest: manifestFor(`${NEXT_SERIES}-beta`), modules: descriptors() });
  expect(beyond).toHaveLength(STOCK_MODULES.length);
  expect(beyond[0]).toContain("requires Lares");
});

test("the rehearsal's checks catch a stock module that still stops before the current series", () => {
  const stale = descriptors((text) => text.replace(BOUND, OLD_BOUND));
  expect(moduleProblems({ manifest: manifestFor(PREVIOUS), modules: stale })).toEqual([]);
  const problems = moduleProblems({
    manifest: manifestFor(SERIES),
    modules: stale,
    expect: rangeExpectations(SERIES),
  });
  expect(problems.filter((p) => p.includes("requires Lares"))).toHaveLength(STOCK_MODULES.length);
  expect(problems.some((p) => p.includes(`refuses ${SERIES}-beta`))).toBe(true);
  // A module that dropped its upper bound is as wrong as one that kept the old one.
  const open = descriptors((text) => text.replace(BOUND, "<9.0.0-0"));
  expect(
    moduleProblems({ manifest: manifestFor(SERIES), modules: open, expect: rangeExpectations(SERIES) }).some((p) =>
      p.includes(`accepts ${NEXT_SERIES}-beta`),
    ),
  ).toBe(true);
});

test("other releases keep the standard check: the module only has to admit the version the vault runs", () => {
  expect(rangeExpectations("0.5.5")).toEqual({ accepts: ["0.5.5"], rejects: [] });
  expect(rangeExpectations("0.6.0")).toEqual({
    accepts: ["0.6.0", "0.6.0-beta"],
    rejects: ["0.7.0-beta", "0.7.0"],
  });
  expect(rangeExpectations("0.6.0-beta.2").accepts).toContain("0.6.0-beta.2");
  expect(rangeExpectations("0.7.0")).toEqual({
    accepts: ["0.7.0", "0.7.0-beta"],
    rejects: ["0.8.0-beta", "0.8.0"],
  });
  const missing = moduleProblems({ manifest: manifestFor("0.5.5"), modules: { "media-log": real("media-log") } });
  expect(missing).toEqual(["finance-ledger: not installed in the vault"]);
  const unlisted = moduleProblems({
    manifest: "lares: 0.5.5\nmodules: []\n",
    modules: { "media-log": real("media-log") },
  });
  expect(unlisted).toContain("media-log: not listed in manifest.yaml");
});

test("the owner's notes come off the module files exactly, and a pin changes only the range", () => {
  for (const module of STOCK_MODULES)
    for (const { path, edit } of ownerFiles(module)) {
      const original = readFileSync(join(REPO, "modules", module, path.slice(moduleFile(module, "").length)), "utf8");
      const edited = edit(original);
      expect(edited).toContain(OWNER_NOTE);
      expect(edited.startsWith(original)).toBe(false);
      expect(withoutOwnerNotes(edited)).toBe(original);
    }
  const text = real("finance-ledger");
  const PINNED_RANGE = pinnedRange("0.5.4", "0.6.0");
  expect(PINNED_RANGE).toBe(">=0.5.4 <0.6.0-0");
  const pinned = pinRange(text, PINNED_RANGE);
  expect(moduleRange(pinned)).toBe(PINNED_RANGE);
  expect(satisfies("0.5.4", PINNED_RANGE)).toBe(true);
  expect(satisfies("0.5.9", PINNED_RANGE)).toBe(true);
  expect(satisfies("0.6.0", PINNED_RANGE)).toBe(false);
  expect(satisfies("0.6.1", pinnedRange("0.6.0", "0.6.1"))).toBe(false);
  expect(satisfies("0.6.0", pinnedRange("0.6.0", "0.6.1"))).toBe(true);
  expect(pinned.replace(PINNED_RANGE, moduleRange(text) as string)).toBe(text);
  expect(() => pinRange("name: x\n", PINNED_RANGE)).toThrow("no lares line");
});

test("at a minor boundary the owner's pin still differs from the stock range it replaces", () => {
  // The previous series' stock range already ends where the new minor starts, so a pin that only named that end was
  // no edit at all.
  for (const [base, target] of [
    ["0.6.1", "0.7.0"],
    [PREVIOUS, SERIES],
  ] as const) {
    const stock = `>=0.0.0 <${target}-0`;
    const pin = pinnedRange(base, target);
    expect(pin).not.toBe(stock);
    expect(moduleRange(pinRange(`lares: "${stock}"\n`, pin))).toBe(pin);
    expect(satisfies(base, pin)).toBe(true);
    expect(satisfies(target, pin)).toBe(false);
  }
});

/** The stock modules installed from a base release of the previous series, then customised by an owner. */
function installedFromOldRelease() {
  const f = evolutionFixture();
  const schemaPath = ".lares/schemas/framework/module.schema.json";
  write(f.source, `template/${schemaPath}`, readFileSync(join(REPO, "template", schemaPath), "utf8"));
  for (const name of STOCK_MODULES) {
    cpSync(join(REPO, "modules", name), join(f.source, "modules", name), { recursive: true });
    write(f.source, `modules/${name}/module.yaml`, previousDescriptor(name));
  }
  f.commit(f.source);
  f.git(f.source, "tag", "-f", OLD);
  const base = f.git(f.source, "rev-parse", "HEAD");
  const cache = new ReleaseCache(f.vault);
  cache.fetch(f.source, OLD, true);
  const installed = releaseFramework(cache.files(base, releaseRoots([...STOCK_MODULES])), [...STOCK_MODULES]);
  for (const [path, file] of installed.files) write(f.vault, path, file.bytes.toString("utf8"));
  writeUpstreamLock(
    f.vault,
    { tag: OLD, commit: base, repository: "unknown" },
    new Map([...installed.files].map(([path, file]) => [path, file.bytes.toString("utf8")])),
  );
  write(f.vault, ".lares/manifest.yaml", manifestFor(PREVIOUS));
  for (const name of STOCK_MODULES)
    for (const { path, edit } of ownerFiles(name)) {
      expect(installed.files.has(path)).toBe(true);
      write(f.vault, path, edit(readFileSync(join(f.vault, path), "utf8")));
    }
  f.commit(f.vault);
  // The release being prepared carries the stock modules as they are in this checkout.
  for (const name of STOCK_MODULES) write(f.source, `modules/${name}/module.yaml`, real(name));
  f.commit(f.source);
  f.release(NEXT);
  return { f, cache };
}

test("an upgrade carries the stock modules to the new range and keeps the owner's edits in their files", () => {
  const { f, cache } = installedFromOldRelease();
  try {
    const plan = upgradeChanges(f.vault, cache, f.source, true, NEXT);
    const changed = new Map(plan.changes.map((change) => [change.path, change]));
    for (const name of STOCK_MODULES) {
      const after = changed.get(moduleFile(name))?.after?.bytes.toString("utf8");
      expect(after).toBeDefined();
      expect(after).toContain(OWNER_NOTE);
      expect(withoutOwnerNotes(after as string)).toBe(real(name));
      expect(moduleRange(after as string)).toBe(moduleRange(real(name)));
      // Files the release did not touch are not in the plan, so the owner's text in them is not rewritten.
      expect(changed.has(moduleFile(name, "README.md"))).toBe(false);
    }
    expect(changed.has(moduleFile("finance-ledger", "importers/demo-bank.mapping.yaml"))).toBe(false);
    const manifest = changed.get(".lares/manifest.yaml")?.after?.bytes.toString("utf8") ?? "";
    expect(manifest).toContain("lares: 1.1.0");
  } finally {
    cache.close();
  }
});

test("an owner who pinned a stock module is stopped before anything is written", () => {
  const { f, cache } = installedFromOldRelease();
  try {
    const path = moduleFile("finance-ledger");
    write(f.vault, path, pinRange(readFileSync(join(f.vault, path), "utf8"), pinnedRange(PREVIOUS, SERIES)));
    f.commit(f.vault);
    const head = f.git(f.vault, "rev-parse", "HEAD");
    const before = readFileSync(join(f.vault, path), "utf8");
    expect(() => upgradeChanges(f.vault, cache, f.source, true, NEXT)).toThrow(
      new RegExp(`Upgrade stopped before writing any vault files[\\s\\S]*${path.replaceAll(".", "\\.")}:`),
    );
    expect(f.git(f.vault, "rev-parse", "HEAD")).toBe(head);
    expect(f.git(f.vault, "status", "--porcelain")).toBe("");
    expect(readFileSync(join(f.vault, path), "utf8")).toBe(before);
  } finally {
    cache.close();
  }
});
