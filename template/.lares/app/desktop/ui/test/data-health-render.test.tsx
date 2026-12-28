/**
 * Rendered coverage for three v0.6.0 review findings, on the real components (server-side render, no DOM):
 *  - #14: an area whose status.md can't be read stays on the Areas page and on its own page, by folder name, with
 *    its status unreadable and nothing of the file shown;
 *  - #12: a table's health line tells invalid rows that are shown (a registry) from those left out (a dataset), and
 *    an unreadable table from an empty one, each linking to Data issues;
 *  - #17: the Data tab of an area shows the file of its own registry when another registry shares the schema, and
 *    its picker tells two registries of one name apart by their paths inside the area (v0.6.1). The picker's
 *    choice by path across a refresh is checked in the real page by src/refresh-self-test.tsx.
 * Fictional data only.
 */
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { areaTabs, buildSnapshot, VaultFiles, type VaultPath, vaultPath } from "@lares/core";
import { renderToStaticMarkup } from "react-dom/server";
import { type Table, tables } from "../src/lib/vault-model.ts";

// ipc.ts decides desktop or web from the page's origin when it loads: stand in for the desktop app's origin.
interface Stub {
  window?: unknown;
}
const stub = globalThis as Stub;
const before = stub.window;

// A page's Back link follows the browser's history (useSyncExternalStore without a server snapshot), which a
// server render has neither of: it shows its fixed parent, as on a deep link. Only `useBack` is replaced, and
// the real module is put back when this file is done.
const realRouter = await import("../src/router.ts");
const fixedBack: typeof realRouter.useBack = (fallback) => fallback;
beforeAll(() => {
  stub.window = {
    location: { protocol: "tauri:", host: "localhost", hash: "" },
    __TAURI__: { core: { invoke: () => Promise.resolve([]) } },
  };
  mock.module("../src/router.ts", () => ({ ...realRouter, useBack: fixedBack }));
});
afterAll(() => {
  mock.module("../src/router.ts", () => ({ ...realRouter }));
  if (before === undefined) delete stub.window;
  else stub.window = before;
});

const read = (path: string) => Bun.file(new URL(`../../../../schemas/${path}`, import.meta.url)).text();
const STATUS_SCHEMA = await read("types/status.schema.json");
const VIEW_SCHEMA = await read("framework/view.schema.json");
const LOOPS_SCHEMA = await read("registries/loops.schema.json");

const STATUS = (title: string) =>
  `---\ntype: status\nupdated: 2026-12-01\nsummary: ${title} summary\n---\n# ${title}\n\nAll fine at ${title}.\n`;

const HEADER = "| id | title | status | opened | review | area | source | cost |\n|---|---|---|---|---|---|---|---|\n";
const loops = (rows: string, header = HEADER) => `---\ntype: registry\nschema: loops\n---\n\n${header}${rows}`;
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

const BASE: Record<string, string> = {
  ".lares/schemas/types/status.schema.json": STATUS_SCHEMA,
  ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
  ".lares/schemas/registries/loops.schema.json": LOOPS_SCHEMA,
};

function vault(files: Record<string, string>, unreadable: readonly string[] = []) {
  // The games dataset is declared only where its file is given: a declared dataset without a file is a table too.
  const declared = "games.csv" in files ? { ".lares/schemas/datasets/games.resource.json": GAMES } : {};
  const map = new Map(Object.entries({ ...BASE, ...declared, ...files }).map(([p, t]) => [vaultPath(p), t])) as Map<
    VaultPath,
    string
  >;
  const all = new VaultFiles(
    map,
    unreadable.map((path) => ({ path: vaultPath(path), reason: "not UTF-8 text" })),
  );
  return { snapshot: buildSnapshot(all), files: all };
}

type Vault = ReturnType<typeof vault>;

async function renderPage(
  state: Vault,
  ui: (c: { AreasPage: typeof import("../src/views/Areas.tsx").AreasPage }) => React.ReactNode,
) {
  const { VaultContext } = await import("../src/vault.tsx");
  const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
  const { AreasPage } = await import("../src/views/Areas.tsx");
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
        {ui({ AreasPage })}
      </SettingsProvider>
    </VaultContext.Provider>,
  );
}

async function renderAreas(state: Vault, area?: string, tab?: string) {
  return renderPage(state, ({ AreasPage }) => (
    <AreasPage snapshot={state.snapshot} files={state.files} area={area} tab={tab} />
  ));
}

async function renderTable(table: Table, embedded = false) {
  const { VaultContext } = await import("../src/vault.tsx");
  const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
  const { TableView } = await import("../src/views/Data.tsx");
  return renderToStaticMarkup(
    <VaultContext.Provider value={{ state: { kind: "loading" }, reload: () => {} }}>
      <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
        <TableView table={table} embedded={embedded} />
      </SettingsProvider>
    </VaultContext.Provider>,
  );
}

const only = (state: Vault, kind: "registry" | "dataset", path?: string) => {
  const found = tables(state.snapshot).find((t) => t.kind === kind && (path === undefined || t.path === path));
  if (found === undefined) throw new Error(`no ${kind} table`);
  return found;
};

/** The health line of a rendered table: its text and where it links, or null when the table says nothing. */
function health(html: string): { text: string; href: string | null } | null {
  const match = /<a\b([^>]*)data-table-health=""([^>]*)>([\s\S]*?)<\/a>/.exec(html);
  if (match === null) return null;
  const attrs = `${match[1]}${match[2]}`;
  return {
    text: (match[3] ?? "").replace(/<[^>]*>/g, ""),
    href: /href="([^"]*)"/.exec(attrs)?.[1] ?? null,
  };
}

describe("an area whose status.md can't be read stays visible (#14)", () => {
  // Each secret appears only in the damaged file: it must reach neither page.
  const DAMAGED: Record<string, string> = {
    // Invalid YAML: an unquoted colon inside the value.
    "areas/boat/status.md":
      "---\ntype: status\nsummary: Service: due in May\n---\n# Boat secrets\n\nHull number 4471.\n",
    // A type no schema defines.
    "areas/bike/status.md": "---\ntype: mystery\nprivate: true\n---\n# Bike vault\n\nFrame code 9120.\n",
    // No frontmatter at all.
    "areas/dog/status.md": "# Dog diary\n\nVet note 3306.\n",
  };
  const SECRETS = [
    "Boat secrets",
    "Hull number",
    "Service: due in May",
    "Bike vault",
    "Frame code",
    "Dog diary",
    "Vet note",
  ];

  const state = () => vault({ "areas/home/status.md": STATUS("Home"), ...DAMAGED }, ["areas/pool/status.md"]);

  test("the Areas page lists every folder, the damaged ones by name and with no summary or text", async () => {
    const out = await renderAreas(state());
    for (const name of ["boat", "bike", "dog", "pool", "home"]) {
      expect(out).toContain(`href="#/areas/${name}"`);
    }
    expect(out).toContain("5 areas");
    expect(out).toContain("Home summary");
    for (const secret of SECRETS) expect(out).not.toContain(secret);
    // A damaged area has no summary of its own: its card says so, instead of showing anything from the file.
    expect(out.match(/No summary yet\./g)).toHaveLength(4);
  });

  test("an area page says its status can't be read and shows nothing from the file", async () => {
    const s = state();
    for (const name of ["boat", "bike", "dog", "pool"]) {
      const out = await renderAreas(s, name);
      expect(out).toContain("Status can&#x27;t be read");
      expect(out).toContain(`areas/${name}/status.md`);
      expect(out).toContain(name.charAt(0).toUpperCase() + name.slice(1));
      expect(out).not.toContain("data-note-body");
      expect(out).not.toContain("This status note has no text yet.");
      expect(out).not.toContain("No such area");
      for (const secret of SECRETS) expect(out).not.toContain(secret);
    }
  });

  test("a readable area keeps its text and never shows the unreadable notice", async () => {
    const out = await renderAreas(state(), "home");
    expect(out).toContain("All fine at Home.");
    expect(out).not.toContain("Status can&#x27;t be read");
  });
});

describe("a table's health line (#12)", () => {
  test("a registry shows its invalid rows and says so", async () => {
    const s = vault({
      "loops.md": loops(row("L-001", "Gate", "20") + row("L-002", "Shed", "30", "someday", "maybe")),
    });
    const table = only(s, "registry");
    for (const embedded of [false, true]) {
      const out = await renderTable(table, embedded);
      expect(health(out)).toEqual({ text: "1 invalid row, shown here · see Data issues", href: "#/issues" });
      expect(out).toContain("2 rows");
      expect(out).toContain("Shed");
    }
  });

  test("a dataset leaves its invalid rows out and says so", async () => {
    const s = vault({ "games.csv": "title,played,hours\nTidewright,2026-11-02,3.5\nBrackish,2026-11-09,many\n" });
    const table = only(s, "dataset");
    expect(table.rows).toHaveLength(1);
    for (const embedded of [false, true]) {
      const out = await renderTable(table, embedded);
      expect(health(out)).toEqual({ text: "1 invalid row not shown · see Data issues", href: "#/issues" });
      expect(out).toContain("Tidewright");
      expect(out).not.toContain("Brackish");
    }
  });

  test("a dataset whose every row is invalid is told apart from an empty one", async () => {
    const out = await renderTable(
      only(vault({ "games.csv": "title,played,hours\nBrackish,2026-11-09,many\n" }), "dataset"),
    );
    expect(health(out)?.text).toBe("1 invalid row not shown · see Data issues");
    expect(out).toContain("No valid rows: every row has a problem listed in Data issues.");
    expect(out).not.toContain("No rows yet.");
  });

  test("counts are plural for several rows", async () => {
    const s = vault({
      "games.csv": "title,played,hours\nA,2026-11-02,x\nB,2026-11-03,y\nC,2026-11-04,1\n",
    });
    expect(health(await renderTable(only(s, "dataset")))?.text).toBe("2 invalid rows not shown · see Data issues");
  });

  test("an unreadable dataset says it can't be read, not that it is empty", async () => {
    const s = vault({ "games.csv": "title,played,hours,mood\nTidewright,2026-11-02,3.5,calm\n" });
    for (const embedded of [false, true]) {
      const out = await renderTable(only(s, "dataset"), embedded);
      expect(health(out)).toEqual({
        text: "Can&#x27;t be read as its schema says · see Data issues",
        href: "#/issues",
      });
      expect(out).toContain("This table can&#x27;t be read");
      expect(out).not.toContain("No rows yet.");
      expect(out).not.toContain("Tidewright");
    }
  });

  test("a registry that doesn't match its schema keeps its rows, unchecked", async () => {
    // `source` is a required column of the loops schema.
    const header = "| id | title | status | opened | review | area |\n|---|---|---|---|---|---|\n";
    const rows = "| L-001 | Gate | open | 2026-11-01 | 2026-12-01 | home |\n";
    const s = vault({ "loops.md": loops(rows, header) });
    const table = only(s, "registry");
    expect(table.unreadable).toBe(true);
    const out = await renderTable(table);
    expect(health(out)).toEqual({
      text: "Doesn&#x27;t match its schema, rows not checked · see Data issues",
      href: "#/issues",
    });
    // Its rows stay visible: only a dataset has nothing to show.
    expect(out).toContain("Gate");
    expect(out).not.toContain("This table can&#x27;t be read");
  });

  test("an empty dataset and a clean registry say nothing about health", async () => {
    const empty = await renderTable(only(vault({ "games.csv": "title,played,hours\n" }), "dataset"));
    expect(health(empty)).toBeNull();
    expect(empty).toContain("No rows yet.");
    const clean = await renderTable(only(vault({ "loops.md": loops(row("L-001", "Gate", "20")) }), "registry"));
    expect(health(clean)).toBeNull();
    expect(clean).not.toContain("data-table-health");
  });

  test("the Raw data list badges the same two states", async () => {
    const s = vault({
      "loops.md": loops(row("L-001", "Gate", "20") + row("L-002", "Shed", "30", "someday", "maybe")),
      "games.csv": "title,played,hours,mood\nTidewright,2026-11-02,3.5,calm\n",
    });
    const { VaultContext } = await import("../src/vault.tsx");
    const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
    const { DataPage } = await import("../src/views/Data.tsx");
    const out = renderToStaticMarkup(
      <VaultContext.Provider value={{ state: { kind: "loading" }, reload: () => {} }}>
        <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
          <DataPage snapshot={s.snapshot} />
        </SettingsProvider>
      </VaultContext.Provider>,
    );
    expect(out).toContain("1 invalid");
    expect(out).toContain("can&#x27;t be read");
  });
});

describe("the Areas Data tab uses the file of its own registry (#17)", () => {
  // Two areas each keep a loops registry; the other area's file sorts first by path, so a lookup by schema name
  // would show the wrong one.
  const state = () =>
    vault({
      "areas/car/status.md": STATUS("Car"),
      "areas/home/status.md": STATUS("Home"),
      "areas/car/loops.md": loops(row("L-001", "Replace tyres", "300")),
      "areas/home/loops.md": loops(row("L-002", "Mend the gate", "20")),
    });

  test("each area shows its own rows", async () => {
    const s = state();
    const home = await renderAreas(s, "home", "data");
    expect(home).toContain("Mend the gate");
    expect(home).not.toContain("Replace tyres");
    const car = await renderAreas(s, "car", "data");
    expect(car).toContain("Replace tyres");
    expect(car).not.toContain("Mend the gate");
  });

  test("a registry at the vault root with the same schema doesn't take over", async () => {
    const s = vault({
      "areas/home/status.md": STATUS("Home"),
      "areas/home/loops.md": loops(row("L-002", "Mend the gate", "20")),
      "a-loops.md": loops(row("L-003", "Fold the awning", "5")),
    });
    expect(tables(s.snapshot).map((t) => t.path)).toEqual(["a-loops.md", "areas/home/loops.md"]);
    const out = await renderAreas(s, "home", "data");
    expect(out).toContain("Mend the gate");
    expect(out).not.toContain("Fold the awning");
  });

  test("two registries of one schema inside one area: the table shown is the file the tab lists first", async () => {
    const s = vault({
      "areas/home/status.md": STATUS("Home"),
      "areas/home/loops.md": loops(row("L-002", "Mend the gate", "20")),
      "areas/home/archive/loops.md": loops(row("L-009", "Paint the fence", "15")),
    });
    const first = areaTabs(s.snapshot, "home").find((t) => t.kind === "data")?.tables[0];
    expect(first?.path).toBeDefined();
    const shown = first?.path === "areas/home/loops.md" ? "Mend the gate" : "Paint the fence";
    const other = shown === "Mend the gate" ? "Paint the fence" : "Mend the gate";
    const out = await renderAreas(s, "home", "data");
    expect(out).toContain(shown);
    expect(out).not.toContain(other);
    // Both tables are offered in the picker, each valued by its kind and path (the column filters' options aren't).
    expect(out.match(/<option value="registry\/areas\/home\/(?:archive\/)?loops\.md"/g)).toHaveLength(2);
  });

  const options = (html: string) =>
    Array.from(html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g), (m) => ({
      value: m[1] ?? "",
      label: m[2] ?? "",
    })).filter((o) => o.value.startsWith("registry/") || o.value.startsWith("dataset/"));

  test("two registries of one name show their paths inside the area; the picker is selected by path", async () => {
    const s = vault({
      "areas/home/status.md": STATUS("Home"),
      "areas/home/loops.md": loops(row("L-002", "Mend the gate", "20")),
      "areas/home/archive/loops.md": loops(row("L-009", "Paint the fence", "15")),
    });
    const out = await renderAreas(s, "home", "data");
    const listed = options(out);
    expect(listed.map((o) => o.label).sort()).toEqual(["archive/loops.md", "loops.md"]);
    // The label never shows the area's own folder or the bare, ambiguous name.
    expect(listed.map((o) => o.label)).not.toContain("loops");
    expect(out).not.toContain("areas/home/loops.md</option>");
    for (const o of listed) expect(o.value).toBe(`registry/areas/home/${o.label}`);
    // The selected option is the table that is shown.
    const selected = /<option value="([^"]*)" selected=""/.exec(out)?.[1];
    expect(selected).toBe(listed[0]?.value);
  });

  test("a name used once stays as it is, even next to a pair that shares one", async () => {
    const { dataTableLabels } = await import("../src/views/Areas.tsx");
    const labels = dataTableLabels("home", [
      { kind: "registry", name: "loops", path: "areas/home/loops.md" },
      { kind: "registry", name: "loops", path: "areas/home/archive/loops.md" },
      { kind: "dataset", name: "games", path: "areas/home/games.csv" },
    ]);
    expect(Object.fromEntries(labels)).toEqual({
      "registry/areas/home/loops.md": "loops.md",
      "registry/areas/home/archive/loops.md": "archive/loops.md",
      "dataset/areas/home/games.csv": "games",
    });
  });

  test("a single registry has no picker and keeps its name", async () => {
    const s = vault({
      "areas/home/status.md": STATUS("Home"),
      "areas/home/loops.md": loops(row("L-002", "Mend the gate", "20")),
    });
    const out = await renderAreas(s, "home", "data");
    expect(options(out)).toHaveLength(0);
    const { dataTableLabels } = await import("../src/views/Areas.tsx");
    expect(dataTableLabels("home", [{ kind: "registry", name: "loops", path: "areas/home/loops.md" }])).toEqual(
      new Map([["registry/areas/home/loops.md", "loops"]]),
    );
  });

  test("the picker can shrink on a narrow screen, so a long name doesn't widen the page", async () => {
    const long = "a-very-long-folder-name-that-keeps-going/and-another-long-folder-name/loops.md";
    const s = vault({
      "areas/home/status.md": STATUS("Home"),
      "areas/home/loops.md": loops(row("L-002", "Mend the gate", "20")),
      [`areas/home/${long}`]: loops(row("L-009", "Paint the fence", "15")),
    });
    const out = await renderAreas(s, "home", "data");
    expect(options(out).map((o) => o.label)).toContain(long);
    // The row, its label and the select's wrapper may all be narrower than the longest option.
    const data = out.slice(out.indexOf("data-area-data"));
    const labelClass = /<label class="([^"]*)"/.exec(data)?.[1] ?? "";
    expect(labelClass.split(" ")).toContain("min-w-0");
    const wrapper = /<span class="([^"]*)"><select/.exec(data)?.[1] ?? "";
    expect(wrapper.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "max-w-full"]));
  });
});
