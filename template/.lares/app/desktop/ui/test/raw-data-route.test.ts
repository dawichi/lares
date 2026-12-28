/**
 * "Open in Raw data" from an agenda item (the row menu and the item sheet) lands on the item's own file when several
 * registry files share one schema, and keeps the plain address for a single file, a dataset and a note. Fictional
 * data only.
 */
import { describe, expect, test } from "bun:test";
import { type AgendaItem, agenda, buildSnapshot, type VaultPath, vaultPath } from "@lares/core";
import { findTable, rawDataHref } from "../src/lib/raw-data-route.ts";
import { tables } from "../src/lib/vault-model.ts";
import { parseRoute } from "../src/router.ts";

const read = (path: string) => Bun.file(new URL(`../../../../schemas/${path}`, import.meta.url)).text();
const LOOPS_SCHEMA = await read("registries/loops.schema.json");

const HEADER = "| id | title | status | opened | review | area | source |\n|---|---|---|---|---|---|---|\n";
const loops = (id: string, title: string) =>
  `---\ntype: registry\nschema: loops\n---\n\n${HEADER}| ${id} | ${title} | open | 2026-11-01 | 2026-12-28 | home | chat |\n`;

const EVENTS = JSON.stringify({
  name: "events",
  path: "events.csv",
  schema: {
    fields: [
      { name: "id", type: "string" },
      { name: "date", type: "date", "lares:agenda": { label: "title" } },
      { name: "title", type: "string" },
    ],
    primaryKey: "id",
  },
});

function vault(files: Record<string, string>) {
  const all: Record<string, string> = {
    ".lares/schemas/registries/loops.schema.json": LOOPS_SCHEMA,
    ".lares/schemas/datasets/events.resource.json": EVENTS,
    "events.csv": "id,date,title\nE-1,2026-12-29,Game night\n",
    ...files,
  };
  const map = new Map(Object.entries(all).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>;
  const snapshot = buildSnapshot(map);
  const items = agenda(snapshot, { today: "2026-12-27", from: "2026-12-27", to: "2027-01-10" }).items;
  return { snapshot, items };
}

const item = (items: AgendaItem[], title: string): AgendaItem => {
  const found = items.find((i) => i.title === title);
  if (found === undefined) throw new Error(`no agenda item ${title}`);
  return found;
};

describe("rawDataHref", () => {
  const shared = vault({ "loops.md": loops("L-001", "Gate"), "areas/home/loops.md": loops("L-002", "Shed") });

  test("a registry whose schema is shared by two files carries its own file", () => {
    const gate = rawDataHref(item(shared.items, "Gate"), shared.snapshot);
    const shed = rawDataHref(item(shared.items, "Shed"), shared.snapshot);
    expect(gate).toBe("#/data/registry/loops/all/loops.md");
    expect(shed).toBe("#/data/registry/loops/all/areas%2Fhome%2Floops.md");
    // The address parses back to the same file, through the existing route.
    expect(parseRoute(shed ?? "")).toEqual({
      view: "data",
      kind: "registry",
      name: "loops",
      tablePath: "areas/home/loops.md",
    });
  });

  test("a single registry file and a dataset keep the plain address", () => {
    const single = vault({ "loops.md": loops("L-001", "Gate") });
    expect(rawDataHref(item(single.items, "Gate"), single.snapshot)).toBe("#/data/registry/loops");
    expect(rawDataHref(item(shared.items, "Game night"), shared.snapshot)).toBe("#/data/dataset/events");
  });

  test("a note has no table to open", () => {
    const gate = item(shared.items, "Gate");
    const note: AgendaItem = { ...gate, source: { kind: "note", name: "appointment", field: "when" } };
    expect(rawDataHref(note, shared.snapshot)).toBeNull();
  });
});

describe("the table the link opens", () => {
  test("each item of two files sharing a schema lands on its own file, not the first", () => {
    const { snapshot, items } = vault({
      "loops.md": loops("L-001", "Gate"),
      "areas/home/loops.md": loops("L-002", "Shed"),
    });
    const all = tables(snapshot);
    const open = (title: string) => {
      const route = parseRoute(rawDataHref(item(items, title), snapshot) ?? "");
      if (route.view !== "data" || route.kind === undefined || route.name === undefined) throw new Error("no table");
      return findTable(all, route.kind, route.name, route.tablePath);
    };
    expect(open("Gate")?.path).toBe("loops.md");
    expect(open("Shed")?.path).toBe("areas/home/loops.md");
    expect(open("Shed")?.rows).toHaveLength(1);
    expect(open("Game night")?.path).toBe("events.csv");
  });

  test("a single file is found by name alone, and an address without a file still opens the first", () => {
    const { snapshot, items } = vault({ "loops.md": loops("L-001", "Gate") });
    const all = tables(snapshot);
    expect(findTable(all, "registry", "loops")?.path).toBe("loops.md");
    expect(rawDataHref(item(items, "Gate"), snapshot)).toBe("#/data/registry/loops");
    expect(findTable(all, "registry", "missing")).toBeUndefined();
  });
});
