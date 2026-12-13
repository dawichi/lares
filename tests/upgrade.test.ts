import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ReleaseCache } from "../template/.lares/app/cli/src/release.ts";
import { checkedBase, loadLock, upgradeChanges } from "../template/.lares/app/cli/src/upgrade.ts";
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
