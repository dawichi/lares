import { expect, test } from "bun:test";
import { buildSnapshot, type VaultPath, vaultPath, viewRows } from "../src/index.ts";

const VIEW_SCHEMA = await Bun.file(new URL("../../../schemas/framework/view.schema.json", import.meta.url)).text();

function vault(views: Record<string, string>) {
  const files: Record<string, string> = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/datasets/games.resource.json": JSON.stringify({
      name: "games",
      path: "games.csv",
      schema: {
        fields: [
          { name: "title", type: "string" },
          { name: "price", type: "number" },
          { name: "owned", type: "boolean" },
        ],
      },
    }),
    "games.csv": "title,price,owned\nTidewright,39.99,true\nPaper Comets,,false\n",
    ...views,
  };
  const snapshot = buildSnapshot(
    new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>,
  );
  // Only the view issues matter here (this minimal vault has no manifest).
  return { ...snapshot, issues: snapshot.issues.filter((i) => i.code.startsWith("view.")) };
}

const view = (chart: string, source = "dataset: games") =>
  `title: T\nplacement: page\nsource:\n  ${source}\nchart:\n${chart}\n`;

test("a valid view is read; its rows become chart data (numbers as numbers, absent as null)", () => {
  const s = vault({ ".lares/views/prices.view.yaml": view("  mark: bar") });
  expect(s.issues).toEqual([]);
  expect(s.views.map((v) => v.name)).toEqual(["prices"]);
  const first = s.views[0];
  if (first === undefined) throw new Error("no view");
  expect(viewRows(first, s)).toEqual([
    { title: "Tidewright", price: 39.99, owned: true },
    { title: "Paper Comets", price: null, owned: false },
  ]);
});

test("forbidden chart keys are refused at any depth, and the view is left out", () => {
  const s = vault({
    ".lares/views/remote.view.yaml": view(
      "  mark: bar\n  layer:\n    - data: { url: x.json }\n  encoding:\n    href: { field: title }",
    ),
  });
  expect(s.views).toEqual([]);
  expect(s.issues.map((i) => i.message)).toEqual([
    "/chart/layer/0/data: not allowed in a chart (Lares supplies the data; no loading or links)",
    "/chart/layer/0/data/url: not allowed in a chart (Lares supplies the data; no loading or links)",
    "/chart/encoding/href: not allowed in a chart (Lares supplies the data; no loading or links)",
  ]);
});

test("an unknown source, a bad file name or bad YAML", () => {
  const s = vault({
    ".lares/views/ghost.view.yaml": view("  mark: bar", "registry: nothing"),
    ".lares/views/Bad Name.view.yaml": view("  mark: bar"),
    ".lares/views/broken.view.yaml": "title: [unclosed\n",
  });
  expect(s.issues.map((i) => `${i.code} ${i.path}`).sort()).toEqual([
    "view.invalid .lares/views/broken.view.yaml",
    "view.unknown-source .lares/views/ghost.view.yaml",
  ]);
});
