import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { textImage } from "../template/.lares/app/cli/src/release.ts";
import { resetChanges } from "../template/.lares/app/cli/src/reset-app.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("full reset includes the license and declared additions while preserving changes outside the app", () => {
  const vault = mkdtempSync(join(tmpdir(), "lares-reset-test-"));
  dirs.push(vault);
  const write = (path: string, value: string) => {
    mkdirSync(dirname(join(vault, path)), { recursive: true });
    writeFileSync(join(vault, path), value);
  };
  const clean = new Map([
    [".lares/app/LICENSE", textImage("Upstream license\n")],
    [".lares/app/cli/src/today.ts", textImage("// upstream\n")],
    [".lares/hooks/pre-commit", textImage("# upstream hook\n", true)],
  ]);
  write(".lares/app/cli/src/today.ts", "// local modification\n");
  write(".lares/app/cli/src/extra.ts", "// local addition\n");
  write(".lares/hooks/pre-commit", "# local hook\n");
  write(
    ".lares/app/CUSTOM.md",
    "# Custom features\n\n## App behavior\n\n- `.lares/app/cli/src/extra.ts`\n\n" +
      "## Local hook\n\n- `.lares/hooks/pre-commit`\n",
  );
  const selection = { full: true, paths: [], features: [] };
  const changes = resetChanges(vault, clean, selection).changes;
  expect(changes.find((item) => item.path === ".lares/app/LICENSE")?.after?.bytes.toString()).toBe(
    "Upstream license\n",
  );
  expect(changes.find((item) => item.path === ".lares/app/cli/src/extra.ts")?.after).toBeNull();
  expect(changes.some((item) => item.path.startsWith(".lares/hooks/"))).toBe(false);
  expect(changes.find((item) => item.path === ".lares/app/CUSTOM.md")?.after?.bytes.toString()).toContain(
    "## Local hook",
  );
  write(".lares/app/cli/src/undeclared.ts", "// other local addition\n");
  expect(() => resetChanges(vault, clean, selection)).toThrow("Declare undeclared app additions");
});

test("selective reset keeps undeclared files out of the plan and refuses direct selection of them", () => {
  const vault = mkdtempSync(join(tmpdir(), "lares-reset-test-"));
  dirs.push(vault);
  mkdirSync(join(vault, ".lares/app"), { recursive: true });
  const locked = ".lares/app/known.ts";
  const undeclared = ".lares/app/extra.ts";
  writeFileSync(join(vault, locked), "// Local edit\n");
  writeFileSync(join(vault, undeclared), "// Undeclared addition\n");
  const base = new Map([
    [locked, textImage("// Upstream\n")],
    [".lares/app/LICENSE", textImage("MIT license fixture\n")],
  ]);
  const selection = { full: false, paths: [locked], features: [] };
  const plan = resetChanges(vault, base, selection);
  expect(plan.changes.map((item) => item.path)).toEqual([locked, ".lares/app/LICENSE"]);
  expect(() => resetChanges(vault, base, { ...selection, paths: [undeclared] })).toThrow("outside the reset inventory");
  expect(() => resetChanges(vault, base, { full: true, paths: [], features: [] })).toThrow(undeclared);
});
