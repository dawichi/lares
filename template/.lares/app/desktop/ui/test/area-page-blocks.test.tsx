import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildSnapshot, type PageBlock, type VaultPath, type ViewRecord, vaultPath } from "@lares/core";
import { renderToStaticMarkup } from "react-dom/server";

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

const record = (name: string, kind: ViewRecord["kind"], title: string): ViewRecord =>
  ({ name, kind, title, path: `.lares/views/${name}.view.yaml`, placement: { area: "car" } }) as unknown as ViewRecord;
const STAT = record("fuel-stat", "stat", "Fuel at a glance");
const TABLE = record("fuel-table", "table", "Fill-ups");
const CHART = record("fuel-chart", "chart", "Fuel by month");

const view = (v: ViewRecord) => <section data-page-block={v.title} data-page-kind="view" data-view={v.name} />;

async function html(blocks: readonly PageBlock[]) {
  const { AreaPageBlocks } = await import("../src/components/AreaPageBlocks.tsx");
  return renderToStaticMarkup(<AreaPageBlocks blocks={blocks} links={() => null} renderView={view} />);
}

const order = (out: string) => [...out.matchAll(/data-view="([^"]+)"/g)].map((m) => m[1]);

// A fictional dataset with the two views of a card: tiles (a headline, tones, a badge) and the latest rows.
const read = (path: string) => Bun.file(new URL(`../../../../schemas/${path}`, import.meta.url)).text();
const VIEW_SCHEMA = await read("framework/view.schema.json");
const FILES = new Map<VaultPath, string>([
  [vaultPath(".lares/schemas/framework/view.schema.json"), VIEW_SCHEMA],
  [
    vaultPath(".lares/schemas/datasets/fuel.resource.json"),
    JSON.stringify({
      name: "fuel",
      path: "areas/car/fuel.csv",
      schema: {
        fields: [
          { name: "date", type: "date" },
          { name: "station", type: "string" },
          { name: "cost_eur", type: "number" },
        ],
      },
    }),
  ],
  [
    vaultPath("areas/car/fuel.csv"),
    "date,station,cost_eur\n2026-12-01,Harbour,40\n2026-12-08,Ridge,35\n2026-12-15,Harbour,38\n2026-12-22,Mill,42\n",
  ],
  [
    vaultPath(".lares/views/fuel-stat.view.yaml"),
    [
      "title: Fuel at a glance",
      "badge: Last 30 days",
      "placement: { area: car }",
      "source: { dataset: fuel }",
      "stat:",
      "  tiles:",
      "    - { label: Spent, aggregate: sum, field: cost_eur, format: money, currency: EUR, tone: chart-1, headline: true }",
      "    - { label: Fill-ups, aggregate: count }",
      "",
    ].join("\n"),
  ],
  [
    vaultPath(".lares/views/fuel-table.view.yaml"),
    [
      "title: Latest fill-ups",
      "placement: { area: car }",
      "source: { dataset: fuel }",
      "table:",
      "  columns: [{ field: date }, { field: station }, { field: cost_eur }]",
      "  sort: [{ field: date, order: desc }]",
      "  limit: 3",
      "",
    ].join("\n"),
  ],
]);

/** A card block drawn the way an area page draws it: `AreaPageCard` through `renderCard`, in a ready vault. */
async function cardHtml(blocks: (stat: ViewRecord, table: ViewRecord) => readonly PageBlock[]) {
  const { AreaPageBlocks } = await import("../src/components/AreaPageBlocks.tsx");
  const { AreaPageCard } = await import("../src/views/Areas.tsx");
  const { VaultContext } = await import("../src/vault.tsx");
  const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
  const { TooltipProvider } = await import("../src/components/ui/tooltip.tsx");
  const snapshot = buildSnapshot(FILES);
  const stat = snapshot.views.find((v) => v.name === "fuel-stat") as ViewRecord;
  const table = snapshot.views.find((v) => v.name === "fuel-table") as ViewRecord;
  const state = {
    kind: "ready" as const,
    snapshot,
    files: FILES,
    documents: new Set<string>(),
    name: "Example",
    today: "2026-12-27",
    checked: 0,
  };
  return renderToStaticMarkup(
    <VaultContext.Provider value={{ state, reload: () => {} }}>
      <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
        <TooltipProvider>
          <AreaPageBlocks
            blocks={blocks(stat, table)}
            links={() => null}
            renderView={view}
            renderCard={(s, t) => <AreaPageCard stat={s} table={t} snapshot={snapshot} />}
          />
        </TooltipProvider>
      </SettingsProvider>
    </VaultContext.Provider>,
  );
}

describe("AreaPageBlocks", () => {
  test("a legacy auto block keeps the window grid; an explicit 2 lets a stat sit beside a table", async () => {
    const auto = await html([{ kind: "views", columns: "auto", views: [STAT, CHART] }]);
    expect(auto).toContain('class="grid gap-5 lg:grid-cols-2"');
    expect(auto).toContain('class="lg:col-span-2"');
    const two = await html([{ kind: "views", columns: 2, views: [STAT, TABLE] }]);
    expect(two).toContain("lg:grid-cols-2");
    expect(two).not.toContain("col-span-2");
  });

  test("columns stack by container width and keep the reading order: first column, then second", async () => {
    const blocks: PageBlock[] = [
      {
        kind: "columns",
        ratio: "1:2",
        columns: [
          [
            { kind: "text", label: "Fuel", text: "## Fuel" },
            { kind: "views", columns: "auto", views: [CHART] },
          ],
          [{ kind: "card", stat: STAT, table: TABLE }],
        ],
      },
    ];
    const out = await html(blocks);
    expect(out).toContain('data-page-layout="columns" data-page-ratio="1:2"');
    expect(out).toContain("@3xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]");
    expect(out).not.toMatch(/\blg:/);
    expect(out.indexOf('data-page-column="1"')).toBeLessThan(out.indexOf('data-page-column="2"'));
    // Without renderCard the card falls back to both views, stat first.
    expect(out).toContain("data-page-card-fallback");
    expect(order(out)).toEqual(["fuel-chart", "fuel-stat", "fuel-table"]);
  });

  test("renderCard draws one card headed by the stat, with the table as a labelled second section", async () => {
    const out = await cardHtml((stat, table) => [{ kind: "card", stat, table }]);
    expect(out).not.toContain("data-page-card-fallback");
    // One block of the page's outline, labelled by the stat; the table inside it adds none.
    expect(out.match(/data-page-block=/g)).toHaveLength(1);
    expect(out).toContain('data-page-block="Fuel at a glance" data-page-kind="view" data-page-card=""');
    const heading = /<h3 id="([^"]+)"[^>]*>Fuel at a glance<\/h3>/.exec(out)?.[1];
    expect(heading).toBeDefined();
    expect(out).toContain(`aria-labelledby="${heading}"`);
    expect(out).toMatch(/<h4 id="[^"]+"[^>]*>Latest fill-ups<\/h4>/);
    expect(out.indexOf("Fuel at a glance")).toBeLessThan(out.indexOf("Latest fill-ups"));
    // The stat's badge and headline, and the table's three latest rows, newest first.
    expect(out).toContain("Last 30 days");
    expect(out).toContain("data-stat-headline");
    expect(out.match(/data-stat-headline/g)).toHaveLength(1);
    const body = out.slice(out.indexOf("<tbody"));
    expect([...body.matchAll(/>(2026-12-\d\d)</g)].map((m) => m[1])).toEqual([
      "2026-12-22",
      "2026-12-15",
      "2026-12-08",
    ]);
    expect(body).toContain("3 of 4 rows");
  });

  test("both views of a card keep their own actions", async () => {
    const out = await cardHtml((stat, table) => [{ kind: "card", stat, table }]);
    for (const name of ["fuel-stat", "fuel-table"]) {
      expect(out).toContain(`data-expand-view="${name}"`);
      expect(out).toContain(`href="#/views/${name}"`);
    }
    expect(out).toContain('aria-label="More for Fuel at a glance"');
    expect(out).toContain('aria-label="More for Latest fill-ups"');
    expect(out).toContain('aria-label="Open Latest fill-ups on its own"');
  });

  test("a card in a column is still one block, in reading order", async () => {
    const out = await cardHtml((stat, table) => [
      {
        kind: "columns",
        ratio: "1:1",
        columns: [[{ kind: "text", label: "Fuel", text: "## Fuel" }], [{ kind: "card", stat, table }]],
      },
    ]);
    expect([...out.matchAll(/data-page-block="([^"]+)"/g)].map((m) => m[1])).toEqual(["Fuel", "Fuel at a glance"]);
  });
});
