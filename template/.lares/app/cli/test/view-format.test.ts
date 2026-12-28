/**
 * The view format of ADR 0019 (LARES-064) on the demo vault: the four kinds, doctor's checks (schema, refused
 * keys, unknown fields), area tabs, and the views skill carrying the same guide as the prompts.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  areaTabs,
  boardModel,
  buildSnapshot,
  readVaultFiles,
  statModel,
  tableModel,
  type VaultPath,
  VIEW_FORMAT,
  VIEW_GUIDE,
  viewRecords,
  viewRows,
} from "@lares/core";
import { BunVaultReader } from "../src/fs-reader.ts";

const DEMO = join(import.meta.dir, "../../../../../demo-vault");
const files = async () => new Map(await readVaultFiles(new BunVaultReader(DEMO)));

const viewIssues = async (yaml: string) => {
  const f = await files();
  f.set(".lares/views/zz-test.view.yaml" as VaultPath, yaml);
  const snapshot = buildSnapshot(f);
  return {
    // One code per kind of problem (the schema may report several violations as view.invalid).
    issues: [...new Set(snapshot.issues.filter((i) => i.path === ".lares/views/zz-test.view.yaml").map((i) => i.code))],
    view: snapshot.views.find((v) => v.name === "zz-test"),
  };
};

describe("view kinds in the demo vault", () => {
  test("every demo view is valid, and each kind is represented", async () => {
    const snapshot = buildSnapshot(await files());
    expect(snapshot.issues.filter((i) => i.code.startsWith("view."))).toEqual([]);
    expect(new Set(snapshot.views.map((v) => v.kind))).toEqual(new Set(["chart", "table", "stat", "board"]));
  });

  test("the career pipeline board, the backlog table and the media-log tiles compute from the rows", async () => {
    const snapshot = buildSnapshot(await files());
    const view = (name: string) => {
      const v = snapshot.views.find((x) => x.name === name);
      if (v === undefined) throw new Error(`no view ${name}`);
      return v;
    };
    const pipeline = view("career-pipeline");
    const board = boardModel(pipeline.board ?? { group: "", title: "" }, viewRecords(pipeline, snapshot));
    expect(board.columns.map((c) => c.value)).toEqual(["active", "waiting", "closed"]);
    expect(board.columns.reduce((n, c) => n + c.rows.length, 0)).toBe(12);
    const backlog = view("hobby-backlog");
    const table = tableModel(backlog.table ?? { columns: [] }, viewRecords(backlog, snapshot));
    expect(table.rows.length).toBeGreaterThan(0);
    expect(table.rows.every((r) => ["backlog", "playing"].includes(String(r.values["status"])))).toBe(true);
    expect(table.rows[0]?.line).toBeGreaterThan(1);
    const numbers = view("media-log-numbers");
    const tiles = statModel(numbers.stat ?? { tiles: [] }, viewRows(numbers, snapshot), "2026-12-08");
    expect(tiles.map((t) => t.label)).toEqual(["In the backlog", "Playing", "Spent on games", "Average rating"]);
    expect(typeof tiles[2]?.value).toBe("number");
  });
});

describe("doctor checks the new kinds", () => {
  const head = "title: T\nplacement: page\nsource:\n  dataset: car-costs\n";
  test("a valid table, stat and board", async () => {
    expect((await viewIssues(`${head}table:\n  columns: [{ field: kind }]\n`)).issues).toEqual([]);
    expect((await viewIssues(`${head}stat:\n  tiles: [{ label: N, aggregate: count }]\n`)).issues).toEqual([]);
    expect((await viewIssues(`${head}board:\n  group: kind\n  title: description\n`)).view?.kind).toBe("board");
  });

  test("two kinds, no kind, an unknown option or an unknown field are refused", async () => {
    expect(
      (
        await viewIssues(
          `${head}table:\n  columns: [{ field: kind }]\nstat:\n  tiles: [{ label: N, aggregate: count }]\n`,
        )
      ).issues,
    ).toEqual(["view.invalid"]);
    expect((await viewIssues(head)).issues).toEqual(["view.invalid"]);
    expect((await viewIssues(`${head}table:\n  columns: [{ field: kind }]\n  url: x\n`)).issues).toEqual([
      "view.invalid",
    ]);
    expect((await viewIssues(`${head}table:\n  columns: [{ field: colour }]\n`)).issues).toEqual([
      "view.unknown-field",
    ]);
    expect(
      (
        await viewIssues(
          `${head}stat:\n  tiles: [{ label: N, aggregate: sum, field: amount, filter: [{ field: k, equals: x }] }]\n`,
        )
      ).issues,
    ).toEqual(["view.unknown-field"]);
    expect((await viewIssues(`${head}chart:\n  mark: bar\n  data: { url: x }\n`)).issues).toContain("view.invalid");
    const tabbed = await viewIssues(
      "title: T\nplacement: { area: car, tab: Costs }\nsource:\n  dataset: car-costs\ntable:\n  columns: [{ field: kind }]\n",
    );
    expect(tabbed.view?.placement).toEqual({ area: "car", tab: "Costs" });
  });
});

describe("area tabs", () => {
  test("declared tabs in order, views on their tab, Data last for an area with datasets", async () => {
    const snapshot = buildSnapshot(await files());
    const car = areaTabs(snapshot, "car");
    expect(car.map((t) => [t.label, t.kind, t.views.map((v) => v.name)])).toEqual([
      ["Overview", "overview", ["car-overview"]],
      ["Costs", "views", ["car-costs-by-kind", "car-costs-by-month"]],
      ["Table", "views", ["car-cost-log"]],
      ["Data", "data", []],
    ]);
    expect(car.at(-1)?.tables.map((t) => t.name)).toEqual(["car-costs"]);
    expect(areaTabs(snapshot, "career").map((t) => t.slug)).toEqual([
      "overview",
      "pipeline",
      "timeline",
      "companies",
      "data",
    ]);
    expect(areaTabs(snapshot, "hobby").map((t) => t.label)).toEqual(["Overview", "Backlog", "Data"]);
    expect(areaTabs(snapshot, "documents").map((t) => t.label)).toEqual(["Overview"]);
  });
});

test("the views skill carries the same format and guide as the prompts", () => {
  const skill = readFileSync(join(import.meta.dir, "../../../skills/lares-views/SKILL.md"), "utf8");
  for (const line of [...VIEW_FORMAT, ...VIEW_GUIDE]) expect(skill).toContain(line);
  expect(skill).toStartWith("---\nname: lares-views\n");
});

test("the fleet example in the agent guide computes one vehicle across an empty month", async () => {
  const example = VIEW_GUIDE.join("\n").match(/\x60{3}yaml\n(title: Hatchback running costs[\s\S]*?)\n\x60{3}/)?.[1];
  if (!example) throw new Error("Missing fleet example in VIEW_GUIDE");
  const f = await files();
  const path = ".lares/views/fleet-hatchback-costs.view.yaml" as VaultPath;
  f.set(path, example);
  f.set(
    "areas/fleet/status.md" as VaultPath,
    "---\ntype: status\narea: fleet\ntabs: [Overview, Costs]\n---\n# Fleet\n",
  );
  f.set(
    ".lares/schemas/datasets/fleet-costs.resource.json" as VaultPath,
    JSON.stringify({
      name: "fleet-costs",
      path: "areas/fleet/data/costs.csv",
      schema: {
        fields: [
          { name: "date", type: "date" },
          { name: "vehicle", type: "string" },
          { name: "kind", type: "string" },
          { name: "amount_eur", type: "number" },
        ],
      },
    }),
  );
  f.set(
    "areas/fleet/data/costs.csv" as VaultPath,
    [
      "date,vehicle,kind,amount_eur",
      "2026-10-01,hatchback,fuel,60",
      "2026-11-02,van,fuel,90",
      "2026-12-10,hatchback,repair,30",
      "2026-12-31,hatchback,fuel,120",
      "",
    ].join("\n"),
  );
  const snapshot = buildSnapshot(f);
  expect(snapshot.issues.filter((i) => i.path === path)).toEqual([]);
  const view = snapshot.views.find((v) => v.path === path);
  if (!view?.stat) throw new Error("Invalid fleet stat view");
  const figures = statModel(view.stat, viewRows(view, snapshot), "2026-12-15");
  expect(figures[0]?.range?.months).toBe(3);
  expect(figures[0]?.value).toBe(30);
  expect(figures[0]?.tile.headline).toBe(true);
});
