import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ReleaseCache, SIGNERS_FILE, SIGNERS_PATH } from "../template/.lares/app/cli/src/release.ts";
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

test("replacement signers cannot authorize their own rotation", () => {
  const f = evolutionFixture();
  const current = f.signer("current");
  const replacement = f.signer("replacement");
  f.pin(current.pin);
  write(f.source, SIGNERS_FILE, replacement.pin.bytes.toString());
  f.commit(f.source);
  f.sign(NEXT, replacement.key);
  const authorized = "v1.2.0";
  write(f.source, `migrations/${authorized}.md`, "# Rotate the signer\n");
  f.commit(f.source);
  f.sign(authorized, current.key);
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => upgradeChanges(f.vault, cache, f.source, true, NEXT)).toThrow("does not match the authorized signers");
    const plan = upgradeChanges(f.vault, cache, f.source, true, authorized);
    const rotation = plan.changes.find((item) => item.path === SIGNERS_PATH);
    expect(rotation?.before?.bytes).toEqual(current.pin.bytes);
    expect(rotation?.after?.bytes).toEqual(replacement.pin.bytes);
    expect(readFileSync(join(f.vault, SIGNERS_PATH), "utf8")).toBe(current.pin.bytes.toString("utf8"));
  } finally {
    cache.close();
  }
});

test.each([false, true])("three-way upgrade handles overlapping edits (overlap: %s)", (overlap) => {
  const f = evolutionFixture();
  const signer = f.signer("current");
  f.pin(signer.pin);
  const local = BASE.replace("First behavior.", "Local behavior.");
  const target = BASE.replace(overlap ? "First behavior." : "Independent behavior.", "Release behavior.");
  write(f.vault, APP, local);
  write(f.source, `template/${APP}`, target);
  f.commit(f.source);
  f.sign(NEXT, signer.key);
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
  const signer = f.signer("current");
  f.pin(signer.pin);
  const path = ".lares/schemas/datasets/events.resource.json";
  const schema = '{"name":"events"}\n';
  write(f.vault, path, schema);
  write(f.source, `template/${path}`, schema);
  f.commit(f.source);
  f.sign(NEXT, signer.key);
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
