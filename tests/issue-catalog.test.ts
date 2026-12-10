import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { ISSUE_CODES } from "../template/.lares/app/core/src/index.ts";

const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

test("every code used by a fixture exists in the catalog", async () => {
  const { Glob } = await import("bun");
  for await (const file of new Glob("*/*/expected.json").scan(FIXTURES)) {
    const expected = (await Bun.file(FIXTURES + file).json()) as { issues: { code: string }[] };
    for (const { code } of expected.issues) expect(Object.keys(ISSUE_CODES)).toContain(code);
  }
});

test("the fixtures README points to the core catalog instead of duplicating it", async () => {
  const readme = await Bun.file(`${FIXTURES}README.md`).text();
  expect(readme).toContain("template/.lares/app/core/src/issues.ts");
});
