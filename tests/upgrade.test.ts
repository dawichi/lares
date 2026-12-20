import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeUpstreamLock } from "../template/.lares/app/cli/src/lock.ts";
import { ReleaseCache, releaseFramework } from "../template/.lares/app/cli/src/release.ts";
import { checkedBase, loadLock, releaseRoots, upgradeChanges } from "../template/.lares/app/cli/src/upgrade.ts";
import { parseYamlMapping, satisfies } from "../template/.lares/app/core/src/index.ts";
import { APP, BASE, cleanupEvolutionFixtures, evolutionFixture, NEXT, OLD, write } from "./evolution-fixture.ts";

afterEach(cleanupEvolutionFixtures);

test.each([OLD, "v0.9.9"])("refuses target %s before attempting a fetch", (tag) => {
  const f = evolutionFixture();
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => upgradeChanges(f.vault, cache, "invalid-source", false, tag)).toThrow("Choose a newer release tag");
  } finally {
    cache.close();
  }
});

test("rejects a moved base tag even if all installed framework bytes are identical", () => {
  const f = evolutionFixture();
  f.git(f.source, "commit", "--allow-empty", "-qm", "Move the old tag");
  f.git(f.source, "tag", "-f", OLD);
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => checkedBase(cache, f.source, true, loadLock(f.vault), [])).toThrow("old tag no longer points");
  } finally {
    cache.close();
  }
});

test("the plan names the recorded and target commits and the diff to review; a lightweight target is refused", () => {
  const f = evolutionFixture();
  write(f.source, `template/${APP}`, BASE.replace("First behavior.", "Release behavior."));
  f.commit(f.source);
  f.git(f.source, "tag", NEXT);
  const lightweight = new ReleaseCache(f.vault);
  try {
    expect(() => upgradeChanges(f.vault, lightweight, f.source, true, NEXT)).toThrow("annotated tag naming");
  } finally {
    lightweight.close();
  }
  f.git(f.source, "tag", "-d", NEXT);
  f.release(NEXT);
  const cache = new ReleaseCache(f.vault);
  try {
    const target = f.git(f.source, "rev-parse", "HEAD");
    const plan = upgradeChanges(f.vault, cache, f.source, true, NEXT);
    expect(plan.commit).toBe(target);
    expect(plan.from).toBe(f.baseCommit);
    expect(plan.review).toEqual([
      `Installed: ${OLD} at ${f.baseCommit} (recorded in upstream.lock)`,
      `Target: ${NEXT} at ${target}`,
      `Review the changed Lares files before approving, in a clone of the release (the commits are not in the vault): git diff ${f.baseCommit} ${target} -- template/.lares migrations`,
    ]);
    expect(plan.changes.map((change) => change.path)).toContain(APP);
    expect(readFileSync(join(f.vault, APP), "utf8")).toBe(BASE);
  } finally {
    cache.close();
  }
});

test.each([false, true])("three-way upgrade handles overlapping edits (overlap: %s)", (overlap) => {
  const f = evolutionFixture();
  const local = BASE.replace("First behavior.", "Local behavior.");
  const target = BASE.replace(overlap ? "First behavior." : "Independent behavior.", "Release behavior.");
  write(f.vault, APP, local);
  write(f.source, `template/${APP}`, target);
  f.commit(f.source);
  f.release(NEXT);
  const cache = new ReleaseCache(f.vault);
  try {
    const plan = () => upgradeChanges(f.vault, cache, f.source, true, NEXT);
    if (overlap) expect(plan).toThrow("overlapping edits");
    else
      expect(
        plan()
          .changes.find((item) => item.path === APP)
          ?.after?.bytes.toString(),
      ).toBe("// Local behavior.\n\n// Release behavior.\n");
    expect(readFileSync(join(f.vault, APP), "utf8")).toBe(local);
  } finally {
    cache.close();
  }
});

test("a new core reserved schema stops planning even if local and target bytes match", () => {
  const f = evolutionFixture();
  const path = ".lares/schemas/datasets/events.resource.json";
  const schema = '{"name":"events"}\n';
  write(f.vault, path, schema);
  write(f.source, `template/${path}`, schema);
  f.commit(f.source);
  f.release(NEXT);
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => upgradeChanges(f.vault, cache, f.source, true, NEXT)).toThrow(
      /new core reserved name[\s\S]*Rename a colliding vault schema first/,
    );
    expect(readFileSync(join(f.vault, path), "utf8")).toBe(schema);
  } finally {
    cache.close();
  }
});

const MODULE_YAML = (range: string) =>
  `name: probe\nversion: 0.1.0\nlares: "${range}"\ndescription: An artificial module for the upgrade path.\nprovides: {}\ndepends: []\n`;

/**
 * An installed module whose range stops just before the target release (the stock modules before 0.5.0): the
 * plan must carry the manifest's new `lares` value and the module's new range together, so the vault is
 * compatible the moment the plan is applied. Artificial versions and module only.
 */
test.each([
  ["the release widens the module range", "<2.0.0-0", true],
  ["the release forgets to widen it", "<1.1.0-0", false],
])("upgrade plan with an installed module: %s", (_name, widened, compatible) => {
  const f = evolutionFixture();
  const schema = join(import.meta.dir, "../template/.lares/schemas/framework/module.schema.json");
  const schemaText = readFileSync(schema, "utf8");
  const schemaPath = ".lares/schemas/framework/module.schema.json";
  // Rebuild the base release with the module, then install it into the vault as setup would.
  write(f.source, `template/${schemaPath}`, schemaText);
  write(f.source, "modules/probe/module.yaml", MODULE_YAML(">=0.0.0 <1.1.0-0"));
  f.commit(f.source);
  f.git(f.source, "tag", "-f", OLD);
  const base = f.git(f.source, "rev-parse", "HEAD");
  const cache = new ReleaseCache(f.vault);
  try {
    cache.fetch(f.source, OLD, true);
    const installed = releaseFramework(cache.files(base, releaseRoots(["probe"])), ["probe"]);
    for (const [path, file] of installed.files) write(f.vault, path, file.bytes.toString("utf8"));
    writeUpstreamLock(
      f.vault,
      { tag: OLD, commit: base, repository: "unknown" },
      new Map([...installed.files].map(([path, file]) => [path, file.bytes.toString("utf8")])),
    );
    write(
      f.vault,
      ".lares/manifest.yaml",
      "lares: 1.0.0\nmodules:\n  - name: probe\n    version: 0.1.0\n    source: upstream\n",
    );
    f.commit(f.vault);
    write(f.source, "modules/probe/module.yaml", MODULE_YAML(widened));
    f.commit(f.source);
    f.release(NEXT);
    const plan = upgradeChanges(f.vault, cache, f.source, true, NEXT);
    const after = (path: string) => plan.changes.find((item) => item.path === path)?.after?.bytes.toString() ?? "";
    const manifest = parseYamlMapping(after(".lares/manifest.yaml"));
    const module = parseYamlMapping(after(".lares/modules/probe/module.yaml"));
    expect(manifest.ok && module.ok).toBe(true);
    if (!manifest.ok || !module.ok) return;
    expect(manifest.value["lares"]).toBe("1.1.0");
    expect(satisfies("1.0.0", ">=0.0.0 <1.1.0-0")).toBe(true);
    expect(satisfies(String(manifest.value["lares"]), String(module.value["lares"]))).toBe(compatible);
  } finally {
    cache.close();
  }
});
