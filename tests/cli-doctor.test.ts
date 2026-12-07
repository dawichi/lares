import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { composeFixture, DEMO_VAULT, FIXTURES, REPO, readExpected, writeTempVault } from "./helpers.ts";

const CLI = join(REPO, "template/.lares/app/cli/src/main.ts");

async function doctor(
  vault: string,
): Promise<{ code: number; json: { issues: { code: string; path: string; line?: number; severity: string }[] } }> {
  const proc = Bun.spawn(["bun", CLI, "doctor", "--only", "contract", "--json", "--vault", vault], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = await new Response(proc.stdout).text();
  return { code: await proc.exited, json: JSON.parse(out) };
}

test("demo vault: exit 0, no issues", async () => {
  const { code, json } = await doctor(DEMO_VAULT);
  expect(code).toBe(0);
  expect(json.issues).toEqual([]);
});

for (const kind of ["invalid", "valid"]) {
  describe(`lares doctor on fixtures/${kind}`, async () => {
    for (const name of await readdir(join(FIXTURES, kind))) {
      test(name, async () => {
        const expected = await readExpected(kind, name);
        const vault = await writeTempVault(await composeFixture(kind, name));
        try {
          const { code, json } = await doctor(vault.dir);
          expect(code).toBe(kind === "invalid" ? 1 : 0);
          const errors = json.issues.filter((i) => i.severity === "error");
          expect([...new Set(errors.map((i) => `${i.code} ${i.path}`))].sort()).toEqual(
            [...new Set(expected.issues.map((i) => `${i.code} ${i.path}`))].sort(),
          );
          for (const want of expected.issues.filter((i) => i.line !== undefined)) {
            const lines = errors.filter((i) => i.code === want.code && i.path === want.path).map((i) => i.line);
            expect(new Set(lines)).toEqual(new Set([want.line]));
          }
        } finally {
          await vault.cleanup();
        }
      });
    }
  });
}
