import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../fixtures/", import.meta.url));

for (const kind of ["invalid", "valid"] as const) {
  for (const name of await readdir(join(ROOT, kind))) {
    test(`${kind}/${name} documents its expected issues`, async () => {
      const expected = (await Bun.file(join(ROOT, kind, name, "expected.json")).json()) as {
        description?: unknown;
        issues?: unknown;
      };
      expect(typeof expected.description).toBe("string");
      expect(Array.isArray(expected.issues)).toBe(true);
      const issues = expected.issues as { code?: unknown; path?: unknown }[];
      if (kind === "invalid") expect(issues.length).toBeGreaterThan(0);
      else expect(issues).toEqual([]);
      for (const issue of issues) {
        expect(typeof issue.code).toBe("string");
        expect(typeof issue.path).toBe("string");
      }
    });
  }
}
