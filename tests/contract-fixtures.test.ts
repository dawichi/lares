import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { buildSnapshot } from "../template/.lares/app/core/src/index.ts";
import { composeFixture, DEMO_VAULT, FIXTURES, readExpected, readTree } from "./helpers.ts";

for (const kind of ["invalid", "valid"]) {
  describe(`fixtures/${kind}`, async () => {
    for (const name of await readdir(join(FIXTURES, kind))) {
      test(name, async () => {
        const expected = await readExpected(kind, name);
        const errors = buildSnapshot(await composeFixture(kind, name)).issues.filter((i) => i.severity === "error");
        const actual = new Set(errors.map((i) => `${i.code} ${i.path}`));
        expect([...actual].sort()).toEqual([...new Set(expected.issues.map((i) => `${i.code} ${i.path}`))].sort());
        for (const want of expected.issues) {
          if (want.line === undefined) continue;
          const lines = errors.filter((i) => i.code === want.code && i.path === want.path).map((i) => i.line);
          expect(new Set(lines)).toEqual(new Set([want.line]));
        }
      });
    }
  });
}

test("the demo vault has no issues at all (errors or warnings)", async () => {
  expect(buildSnapshot(await readTree(DEMO_VAULT)).issues).toEqual([]);
});

test("the snapshot keeps the demo data: notes, registries, typed dataset rows", async () => {
  const snapshot = buildSnapshot(await readTree(DEMO_VAULT));
  expect(snapshot.notes.map((n) => n.path)).toEqual([
    "areas/finance-ledger/status.md",
    "areas/home/status.md",
    "areas/media-log/status.md",
  ] as never);
  expect(snapshot.registries.map((r) => [r.path, r.rows.length])).toEqual([
    ["decisions.md", 2],
    ["loops.md", 4],
    ["reminders.md", 4],
  ] as never);
  const games = snapshot.datasets.get("media-log.games");
  expect(games?.rows?.length).toBe(5);
  expect(games?.rows?.[0]?.values.get("price_eur")?.key).toBe("19.99");
  const ledger = snapshot.datasets.get("finance-ledger.transactions");
  expect(ledger?.rows?.length).toBe(45); // 39 recorded by hand, 6 imported from the demo-bank statement
  expect(ledger?.resource.importTarget).toEqual({ key: "import_key", source: "source" });
  expect(ledger?.resource.links).toEqual(["links"]);
  expect(snapshot.manifest?.["vault"]).toEqual({ name: "demo-vault", timezone: "Europe/Lisbon" });
});
