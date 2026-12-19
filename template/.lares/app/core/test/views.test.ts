import { expect, test } from "bun:test";
import { buildSnapshot, customizationPrompt, type VaultPath, vaultPath, viewRows } from "../src/index.ts";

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

test("chart width is optional, validated and retained for area tabs", () => {
  const path = ".lares/views/prices.view.yaml";
  const chart = view("  mark: line").replace("placement: page", "placement: { area: games }");
  for (const size of ["normal", "wide"] as const) {
    const s = vault({ [path]: `${chart}size: ${size}\n` });
    expect(s.issues).toEqual([]);
    expect(s.views[0]?.size).toBe(size);
  }
  expect(vault({ [path]: chart }).views[0]?.size).toBeUndefined();
  // A standalone page accepts the key (it is ignored there) and keeps it.
  const page = vault({ [path]: `${view("  mark: line")}size: wide\n` });
  expect(page.issues).toEqual([]);
  expect(page.views[0]?.size).toBe("wide");
  for (const invalid of ["giant", "Wide", "null", "1", "[wide]", '""']) {
    const s = vault({ [path]: `${chart}size: ${invalid}\n` });
    expect(s.views).toEqual([]);
    expect(s.issues.map((i) => i.code)).toEqual(["view.invalid"]);
    expect(s.issues[0]?.message).toContain("/size");
  }
});

test("a size on a table, stat or board is refused for that reason alone", () => {
  const header = "title: T\nplacement: { area: games }\nsource:\n  dataset: games\n";
  const kinds: Record<"table" | "stat" | "board", string> = {
    table: "table: { columns: [{ field: title }] }\n",
    stat: "stat: { tiles: [{ label: Total, aggregate: sum, field: price }] }\n",
    board: "board: { group: title, title: title }\n",
  };
  for (const kind of ["table", "stat", "board"] as const) {
    const body = kinds[kind];
    // The same view without a size is valid, so the size is the only fault.
    const plain = vault({ ".lares/views/k.view.yaml": header + body });
    expect(plain.issues).toEqual([]);
    expect(plain.views.map((v) => v.kind)).toEqual([kind]);
    for (const size of ["wide", "normal"]) {
      const s = vault({ ".lares/views/k.view.yaml": `${header}size: ${size}\n${body}` });
      expect(s.views).toEqual([]);
      expect(s.issues.map((i) => `${i.code} ${i.message}`)).toEqual([
        'view.invalid /: Instance has "size" but does not have "chart".',
      ]);
    }
  }
});

test("customizing a view keeps its size in the prompt's example and current content", () => {
  const files = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/datasets/games.resource.json": JSON.stringify({
      name: "games",
      path: "games.csv",
      schema: { fields: [{ name: "title", type: "string" }] },
    }),
    "games.csv": "title\nTidewright\n",
    ".lares/views/wide.view.yaml":
      "title: Wide\nplacement: { area: games }\nsize: wide\nsource:\n  dataset: games\nchart:\n  mark: line\n",
    ".lares/views/plain.view.yaml":
      "title: Plain\nplacement: { area: games }\nsource:\n  dataset: games\nchart:\n  mark: line\n",
  };
  const snapshot = buildSnapshot(
    new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>,
  );
  const wide = customizationPrompt(snapshot, { kind: "edit-view", view: "wide" });
  // The generic chart guide mentions `size`, so look only at the quoted current content.
  const current = (text: string) => /Its current content:\n```yaml\n([\s\S]*?)\n```/.exec(text)?.[1] ?? "";
  expect(current(wide.text)).toContain("\nsize: wide\n");
  const plain = customizationPrompt(snapshot, { kind: "edit-view", view: "plain" });
  expect(current(plain.text)).toContain("title: Plain");
  expect(current(plain.text)).not.toContain("size:");
});
