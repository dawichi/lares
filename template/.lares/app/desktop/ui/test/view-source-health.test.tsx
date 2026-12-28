/**
 * Raw data and views say what they leave out (issues #12 and #17): rows counted once, registry rows shown as
 * written, a table that can't be read told apart from an empty one, and each registry file its own table.
 * Fictional data only.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath, vaultPath } from "@lares/core";
import { renderToStaticMarkup } from "react-dom/server";
import { tables } from "../src/lib/vault-model.ts";

// ipc.ts decides desktop or web from the page's origin when it loads: stand in for the desktop app's origin.
interface Stub {
  window?: unknown;
}
const stub = globalThis as Stub;
const before = stub.window;
beforeAll(() => {
  stub.window = {
    location: { protocol: "tauri:", host: "localhost", hash: "" },
    __TAURI__: { core: { invoke: () => Promise.resolve([]) } },
  };
});
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});

const read = (path: string) => Bun.file(new URL(`../../../../schemas/${path}`, import.meta.url)).text();
const VIEW_SCHEMA = await read("framework/view.schema.json");
const LOOPS_SCHEMA = await read("registries/loops.schema.json");

const HEADER = "| id | title | status | opened | review | area | source | cost |\n|---|---|---|---|---|---|---|---|\n";
const loops = (rows: string) => `---\ntype: registry\nschema: loops\n---\n\n${HEADER}${rows}`;
const row = (id: string, title: string, cost: string, review = "2026-12-01", status = "open") =>
  `| ${id} | ${title} | ${status} | 2026-11-01 | ${review} | home | chat | ${cost} |\n`;

const GAMES = JSON.stringify({
  name: "games",
  path: "games.csv",
  schema: {
    fields: [
      { name: "title", type: "string" },
      { name: "played", type: "date" },
      { name: "hours", type: "number" },
    ],
  },
});

function snapshot(files: Record<string, string>) {
  const all: Record<string, string> = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/registries/loops.schema.json": LOOPS_SCHEMA,
    ".lares/schemas/datasets/games.resource.json": GAMES,
    ".lares/views/games.view.yaml":
      "title: Games\nplacement: page\nsource:\n  dataset: games\ntable:\n  columns:\n    - { field: title }\n",
    ".lares/views/loops.view.yaml":
      "title: Loops\nplacement: page\nsource:\n  registry: loops\ntable:\n  columns:\n    - { field: title }\n    - { field: cost }\n",
    ...files,
  };
  const map = new Map(Object.entries(all).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>;
  return { snapshot: buildSnapshot(map), files: map };
}

async function render(state: ReturnType<typeof snapshot>, name: string) {
  const { VaultContext } = await import("../src/vault.tsx");
  const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
  const { ViewChart } = await import("../src/views/ViewKinds.tsx");
  const view = state.snapshot.views.find((v) => v.name === name);
  if (view === undefined) throw new Error(`no view ${name}`);
  const ready = {
    kind: "ready" as const,
    ...state,
    documents: new Set<string>(),
    name: "Example",
    today: "2026-12-27",
    checked: 0,
  };
  return renderToStaticMarkup(
    <VaultContext.Provider value={{ state: ready, reload: () => {} }}>
      <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
        <ViewChart view={view} snapshot={state.snapshot} />
      </SettingsProvider>
    </VaultContext.Provider>,
  );
}

describe("Raw data", () => {
  test("a registry counts invalid rows, not problems, and still shows them", () => {
    const { snapshot: s } = snapshot({
      "loops.md": loops(row("L-001", "Gate", "20") + row("L-002", "Shed", "30", "someday", "maybe")),
    });
    const table = tables(s).find((t) => t.kind === "registry");
    expect(table?.rows).toHaveLength(2);
    expect({ invalid: table?.invalid, shown: table?.invalidShown, unreadable: table?.unreadable }).toEqual({
      invalid: 1,
      shown: true,
      unreadable: false,
    });
    expect(table?.columns.find((c) => c.name === "cost")?.type).toBe("number");
  });

  test("a dataset with an undeclared column is unreadable, not empty", () => {
    const { snapshot: s } = snapshot({ "games.csv": "title,played,hours,mood\nTidewright,2026-11-02,3.5,calm\n" });
    const table = tables(s).find((t) => t.kind === "dataset");
    expect({ rows: table?.rows.length, unreadable: table?.unreadable, shown: table?.invalidShown }).toEqual({
      rows: 0,
      unreadable: true,
      shown: false,
    });
  });

  test("two registries of one schema are two tables, one per file", () => {
    const { snapshot: s } = snapshot({
      "loops.md": loops(row("L-001", "Gate", "20")),
      "areas/home/loops.md": loops(row("L-002", "Shed", "100")),
    });
    expect(
      tables(s)
        .filter((t) => t.kind === "registry")
        .map((t) => t.path),
    ).toEqual(["areas/home/loops.md", "loops.md"]);
  });
});

describe("a view's source", () => {
  test("a dataset that can't be read says so and links to Data issues, instead of 'no rows yet'", async () => {
    const out = await render(
      snapshot({ "games.csv": "title,played,hours,mood\nTidewright,2026-11-02,3.5,calm\n" }),
      "games",
    );
    expect(out).toContain("The source can&#x27;t be read");
    expect(out).toContain('href="#/issues"');
    expect(out).not.toContain("no rows yet");
  });

  test("an empty dataset still reads as empty", async () => {
    const out = await render(snapshot({ "games.csv": "title,played,hours\n" }), "games");
    expect(out).toContain("The source has no rows yet.");
    expect(out).not.toContain("data-view-health");
  });

  test("a view that skips an invalid row counts it once beside its row count", async () => {
    const out = await render(
      snapshot({
        "loops.md": loops(row("L-001", "Gate", "20") + row("L-002", "Shed", "30", "someday", "maybe")),
        "areas/home/loops.md": loops(row("L-003", "Tap", "5")),
      }),
      "loops",
    );
    expect(out).toMatch(/2 rows from loops/);
    expect(out).toMatch(/data-view-health[\s\S]*1 invalid row skipped/);
  });
});
