import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { buildSnapshot, type VaultPath, type VaultSnapshot } from "../template/.lares/app/core/src/index.ts";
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

test("an optional column missing from a dataset's header is a warning that names it, and its rows are read", async () => {
  const snapshot = buildSnapshot(await composeFixture("valid", "missing-optional-column"));
  const issues = snapshot.issues.filter((i) => i.code.startsWith("dataset."));
  expect(issues.map((i) => [i.code, i.severity, i.path as string, i.line, i.message])).toEqual([
    [
      "dataset.missing-column",
      "warning",
      "areas/media-log/data/games.csv",
      1,
      "Optional columns missing from the header, read as empty: started, rating",
    ],
  ]);
  const rows = snapshot.datasets.get("media-log.games")?.rows ?? [];
  expect(rows.map((r) => [r.values.get("id")?.key, r.values.has("rating")])).toEqual([
    ["G-001", false],
    ["G-002", false],
  ]);
});

test("only a dataset marked lares:optional may come without its file; it then has no rows", async () => {
  const csv = "areas/media-log/data/games.csv" as VaultPath;
  const descriptor = ".lares/schemas/datasets/media-log.games.resource.json" as VaultPath;
  const files = new Map(await readTree(DEMO_VAULT));
  files.delete(csv);
  const about = (s: VaultSnapshot) => s.issues.filter((i) => i.path === descriptor).map((i) => [i.code, i.severity]);
  const marked = (value: unknown) =>
    buildSnapshot(
      new Map(files).set(
        descriptor,
        JSON.stringify({ ...JSON.parse(files.get(descriptor) ?? ""), "lares:optional": value }),
      ),
    );
  const required = buildSnapshot(files);
  expect(about(required)).toEqual([["dataset.missing-file", "error"]]);
  expect(required.datasets.get("media-log.games")?.rows).toBeNull();
  expect(about(marked(true))).toEqual([]);
  expect(marked(true).datasets.get("media-log.games")?.rows).toEqual([]);
  expect(about(marked("yes"))).toEqual([["schema.invalid", "error"]]);
});

test("the demo vault has no issues at all (errors or warnings)", async () => {
  expect(buildSnapshot(await readTree(DEMO_VAULT)).issues).toEqual([]);
});

test("the snapshot keeps the demo data: notes, registries, typed dataset rows", async () => {
  const snapshot = buildSnapshot(await readTree(DEMO_VAULT));
  expect(snapshot.notes.map((n) => String(n.path)).sort()).toEqual([
    "areas/car/status.md",
    "areas/career/status.md",
    "areas/documents/status.md",
    "areas/finance-ledger/status.md",
    "areas/hobby/status.md",
    "areas/home/status.md",
    "areas/journal/status.md",
    "areas/media-log/status.md",
    "areas/side-projects/status.md",
  ]);
  expect(snapshot.registries.map((r) => [String(r.path), r.rows.length])).toEqual([
    ["decisions.md", 6],
    ["loops.md", 18],
    ["reminders.md", 8],
  ]);
  const games = snapshot.datasets.get("media-log.games");
  expect(games?.rows?.length).toBe(5);
  expect(games?.rows?.[0]?.values.get("price_eur")?.key).toBe("19.99");
  const ledger = snapshot.datasets.get("finance-ledger.transactions");
  expect(ledger?.rows?.length ?? 0).toBeGreaterThanOrEqual(950);
  const statementMonths = new Set(
    ledger?.rows?.filter((r) => r.values.has("import_key")).map((r) => r.values.get("date")?.key.slice(0, 7)),
  );
  expect(statementMonths).toEqual(new Set(["2026-10", "2026-11", "2026-12"]));
  expect(ledger?.resource.importTarget).toEqual({ key: "import_key", source: "source" });
  expect(ledger?.resource.links).toEqual(["links"]);
  expect(snapshot.manifest?.["vault"]).toEqual({
    name: "demo-vault",
    timezone: "Europe/Lisbon",
    use: "personal",
    language: "en",
  });
});
