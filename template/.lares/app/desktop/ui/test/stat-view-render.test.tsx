/**
 * Stat views as the dashboard draws them (views/ViewKinds.tsx, spec/views.md v0.6.0): the badge and the headline in
 * the header, drawn once; the tiles' tones, counts and formats; long amounts; the thumbnail; and the compact
 * stat + table card. Static markup over a dataset, with views built here so the test does not depend on the view
 * schema of any release. Fictional data only.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath, type ViewRecord, vaultPath } from "@lares/core";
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

const LEDGER = JSON.stringify({
  name: "ledger",
  path: "ledger.csv",
  schema: {
    fields: [
      { name: "title", type: "string" },
      { name: "day", type: "date" },
      { name: "amount_eur", type: "number" },
      { name: "units", type: "integer" },
    ],
  },
});
const CSV = [
  "title,day,amount_eur,units",
  "Hinge,2026-11-03,100,3",
  "Latch,2026-12-05,1200000.5,4",
  "Bolt,2026-12-20,34.5,5",
  "",
].join("\n");

const files = new Map<VaultPath, string>([
  [vaultPath(".lares/schemas/datasets/ledger.resource.json"), LEDGER],
  [vaultPath("ledger.csv"), CSV],
]);
const snapshot = buildSnapshot(files);

const view = (extra: Record<string, unknown>): ViewRecord =>
  ({
    name: "numbers",
    path: ".lares/views/numbers.view.yaml",
    title: "Workshop numbers",
    placement: { page: true },
    source: { dataset: "ledger" },
    kind: "stat",
    ...extra,
  }) as unknown as ViewRecord;

const SPENT = { label: "Spent", aggregate: "sum", field: "amount_eur" };
const UNITS = { label: "Units per entry", aggregate: "average", field: "units" };
const ENTRIES = { label: "Entries", aggregate: "count" };
const stat = (tiles: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
  view({ stat: { period: { field: "day", unit: "month" }, tiles }, ...extra });

async function draw(
  render: (m: typeof import("../src/views/ViewKinds.tsx")) => React.ReactNode,
  shown: typeof snapshot = snapshot,
  dateFormat?: "day-month" | "month-day",
) {
  const { VaultContext } = await import("../src/vault.tsx");
  const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
  const kinds = await import("../src/views/ViewKinds.tsx");
  const ready = {
    kind: "ready" as const,
    snapshot: shown,
    files,
    documents: new Set<string>(),
    name: "Example",
    today: "2026-12-27",
    checked: 0,
  };
  return renderToStaticMarkup(
    <VaultContext.Provider value={{ state: ready as never, reload: () => {} }}>
      <SettingsProvider
        initial={
          dateFormat === undefined ? EMPTY_SETTINGS : { ...EMPTY_SETTINGS, preferences: { date_format: dateFormat } }
        }
        brainScope={null}
      >
        {render(kinds)}
      </SettingsProvider>
    </VaultContext.Provider>,
  );
}

const count = (out: string, needle: string) => out.split(needle).length - 1;
const tiles = (out: string) => [...out.matchAll(/<(?:li|div)[^>]*data-stat-tile[^>]*>([\s\S]*?)<\/(?:li|div)>/g)];

describe("a stat view's figures", () => {
  test("an average of integers keeps its fraction, an explicit format wins, a count is an integer", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody
        view={stat([UNITS, { ...UNITS, label: "Whole units", format: "integer" }, ENTRIES])}
        snapshot={snapshot}
      />
    ));
    const [avg, whole, entries] = tiles(out).map((m) => m[1] ?? "");
    expect(avg).toContain(">4.5<");
    expect(whole).toContain(">5<");
    expect(entries).toContain(">2<");
  });

  test("amounts are money with tabular figures, and the change against the previous period is described", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody view={stat([{ ...SPENT, compare: "previous" }])} snapshot={snapshot} />
    ));
    expect(out).toContain("€1,200,035.00");
    expect(out).toContain("+€1,199,935.00 vs previous");
    expect(out).toContain('data-stat-value=""');
  });

  test("a long amount tells its tile how many characters it has, so the value can shrink to fit", async () => {
    const out = await draw(({ ViewBody }) => <ViewBody view={stat([SPENT])} snapshot={snapshot} />);
    expect(out).toContain("--stat-chars:13");
  });
});

describe("the grid", () => {
  test("its columns come from the container, never from the window", async () => {
    const out = await draw(({ ViewBody }) => <ViewBody view={stat([SPENT, UNITS, ENTRIES])} snapshot={snapshot} />);
    expect(out).toContain('data-view-stat=""');
    expect(out).toContain('data-stat-count="3"');
    expect(out).not.toMatch(/(?:sm|md|lg|xl):grid-cols|grid-cols-/);
  });

  test("six tiles are marked for the three-by-two layout", async () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...ENTRIES, label: `Tile ${i + 1}` }));
    const out = await draw(({ ViewBody }) => <ViewBody view={stat(six)} snapshot={snapshot} />);
    expect(out).toContain('data-stat-count="6"');
    expect(count(out, "data-stat-tile")).toBe(6);
  });

  describe("the schema's eight tiles", () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ ...ENTRIES, label: `Tile ${i + 1}` }));
    const gridTiles = (out: string) => count(out, "<li ");

    test("eight normal tiles are all drawn, none dropped", async () => {
      const out = await draw(({ ViewBody }) => <ViewBody view={stat(eight)} snapshot={snapshot} />);
      expect(out).toContain('data-stat-count="8"');
      expect(gridTiles(out)).toBe(8);
      for (let i = 1; i <= 8; i += 1) expect(out).toContain(`Tile ${i}<`);
    });

    test("a hoisted headline and seven more tiles: the header shows one, the grid the other seven", async () => {
      const nine = [{ ...SPENT, headline: true }, ...eight.slice(0, 7)];
      const out = await draw(({ ViewChart }) => <ViewChart view={stat(nine)} snapshot={snapshot} heading />);
      expect(count(out, "data-stat-headline")).toBe(1);
      expect(out).toContain('data-stat-count="7"');
      expect(gridTiles(out)).toBe(7);
      for (let i = 1; i <= 7; i += 1) expect(out).toContain(`Tile ${i}<`);
    });

    test("the compact card still shows two tiles", async () => {
      const out = await draw(({ ViewThumb }) => <ViewThumb view={stat(eight)} snapshot={snapshot} />);
      expect(out).toContain("data-stat-compact");
      expect(count(out, "data-stat-tile")).toBe(2);
    });
  });

  test("a tile takes its tone, and an unknown tone is ignored", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody
        view={stat([
          { ...SPENT, tone: "chart-3" },
          { ...ENTRIES, tone: "muted" },
          { ...UNITS, tone: "magenta" },
        ])}
        snapshot={snapshot}
      />
    ));
    const [a, b, c] = [...out.matchAll(/<li[^>]*data-stat-tile[^>]*>/g)].map((m) => m[0]);
    expect(a).toContain('data-stat-tone="chart-3"');
    expect(b).toContain('data-stat-tone="muted"');
    expect(c).not.toContain("data-stat-tone");
  });
});

describe("badge and headline", () => {
  const withHeadline = stat([{ ...SPENT, headline: true, tone: "chart-2", compare: "previous" }, UNITS, ENTRIES], {
    badge: "Q4 2026",
  });

  test("the headline is in the header, once, beside the title and the badge, and is not in the grid", async () => {
    const out = await draw(({ ViewChart }) => <ViewChart view={withHeadline} snapshot={snapshot} heading />);
    expect(count(out, "data-stat-headline")).toBe(1);
    expect(count(out, "Spent")).toBe(1);
    expect(count(out, "€1,200,035.00")).toBe(1);
    const header = out.slice(out.indexOf("data-view-header"), out.indexOf("data-view-stat"));
    expect(header).toContain("Workshop numbers");
    expect(header).toContain('data-view-badge=""');
    expect(header).toContain("Q4 2026");
    expect(header).toContain("data-stat-headline");
    // The title, the badge, then the headline at the right.
    expect(header.indexOf("Workshop numbers")).toBeLessThan(header.indexOf("Q4 2026"));
    expect(header.indexOf("Q4 2026")).toBeLessThan(header.indexOf("data-stat-headline"));
    expect(out).toContain('data-stat-count="2"');
    expect(out).toContain('data-stat-tone="chart-2"');
    expect(out).toContain('data-stat-scale="');
    expect(out).toContain("+€1,199,935.00 vs previous");
  });

  test("the headline keeps the view's menu, and its source line stays", async () => {
    const out = await draw(({ ViewChart }) => (
      <ViewChart
        view={withHeadline}
        snapshot={snapshot}
        heading
        menu={
          <button type="button" data-menu="">
            More
          </button>
        }
      />
    ));
    expect(out).toContain('data-menu=""');
    expect(out.indexOf("data-stat-headline")).toBeLessThan(out.indexOf("data-menu"));
    expect(out).toContain("3 rows from");
  });

  test("a standalone view (no heading, the page owns the title) still shows its badge and headline", async () => {
    const out = await draw(({ ViewChart }) => <ViewChart view={withHeadline} snapshot={snapshot} />);
    expect(out).not.toContain("<h3");
    expect(out).toContain("Q4 2026");
    expect(count(out, "data-stat-headline")).toBe(1);
  });

  test("a headline alone leaves no empty grid", async () => {
    const out = await draw(({ ViewChart }) => (
      <ViewChart view={stat([{ ...SPENT, headline: true }])} snapshot={snapshot} heading />
    ));
    expect(count(out, "data-stat-headline")).toBe(1);
    expect(out).not.toContain("data-stat-grid");
  });

  test("without a header to show it, the headline is the first tile of the grid and spans its row", async () => {
    const out = await draw(({ ViewBody }) => <ViewBody view={withHeadline} snapshot={snapshot} />);
    expect(count(out, "data-stat-headline")).toBe(1);
    expect(out).toMatch(/data-stat-grid[^>]*data-stat-count="2"[\s\S]*<li[^>]*data-stat-headline/);
    expect(out.indexOf("data-stat-headline")).toBeLessThan(out.indexOf("Units per entry"));
  });

  test("a second headline is a plain tile; the first one wins", async () => {
    const out = await draw(({ ViewChart }) => (
      <ViewChart
        view={stat([
          { ...SPENT, headline: true },
          { ...ENTRIES, headline: true },
        ])}
        snapshot={snapshot}
      />
    ));
    expect(count(out, "data-stat-headline")).toBe(1);
    expect(count(out, "data-stat-tile")).toBe(2);
  });

  test("a badge is plain text: markup in it is shown as text, and a long one is cut", async () => {
    const out = await draw(({ ViewChart }) => (
      <ViewChart view={stat([SPENT], { badge: `<b>Hi</b>${"x".repeat(60)}` })} snapshot={snapshot} heading />
    ));
    expect(out).not.toContain("<b>Hi");
    expect(out).toContain("&lt;b&gt;Hi&lt;/b&gt;");
    expect(out).not.toContain("x".repeat(30));
  });

  test("a table or chart view shows its badge beside its title too", async () => {
    const table = view({ kind: "table", table: { columns: [{ field: "title" }] }, badge: "Draft" });
    const out = await draw(({ ViewChart }) => <ViewChart view={table} snapshot={snapshot} heading />);
    expect(out).toContain('data-view-badge=""');
    expect(out).not.toContain("data-stat-headline");
  });

  test("a view with neither has no badge and no headline markup", async () => {
    const out = await draw(({ ViewChart }) => <ViewChart view={stat([SPENT, ENTRIES])} snapshot={snapshot} heading />);
    expect(out).not.toContain("data-view-badge");
    expect(out).not.toContain("data-stat-headline");
    expect(out).not.toContain("data-view-has-headline");
  });
});

describe("the thumbnail", () => {
  test("shows the headline first, two tiles across, without the change lines", async () => {
    const v = stat([{ ...ENTRIES }, { ...SPENT, headline: true, compare: "previous" }, UNITS]);
    const out = await draw(({ ViewThumb }) => <ViewThumb view={v} snapshot={snapshot} />);
    expect(out).toContain("data-stat-compact");
    expect(count(out, "data-stat-tile")).toBe(2);
    expect(out.indexOf("Spent")).toBeLessThan(out.indexOf("Entries"));
    expect(out).not.toContain("data-stat-delta");
  });
});

describe("the compact stat and table card", () => {
  const table = view({
    name: "entries",
    title: "Entries",
    kind: "table",
    table: { columns: [{ field: "title" }, { field: "amount_eur" }] },
  });
  const stats = stat([{ ...SPENT, headline: true }, UNITS], { badge: "Q4" });

  test("one card: the stat's title, badge and headline on top, its tiles, then the table under its own title", async () => {
    const out = await draw(({ StatTableCard }) => (
      <StatTableCard stat={stats} table={table} snapshot={snapshot} menu={(v) => <i data-menu={v.name} />} />
    ));
    expect(count(out, "data-page-card=")).toBe(1);
    expect(out).toContain('data-page-card-views="numbers entries"');
    expect(out).toContain('data-page-block="Workshop numbers"');
    expect(count(out, "data-stat-headline")).toBe(1);
    expect(out).toContain('data-view-badge=""');
    expect(out).toContain("<h3");
    expect(out).toContain("<h4");
    expect(out.indexOf("data-stat-headline")).toBeLessThan(out.indexOf("data-page-card-table"));
    expect(out).toContain('data-page-card-table="entries"');
    expect(out).toContain('data-menu="numbers"');
    expect(out).toContain('data-menu="entries"');
    // The section is named by the stat's title, and the table section by its own.
    const ids = [...out.matchAll(/aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(out).toContain(`id="${id}"`);
  });
});

describe("a per-month tile and its range", () => {
  // Rows: 3 Nov (3 units), 5 Dec (4), 20 Dec (5); today is 27 Dec 2026.
  const MONTHLY = { label: "Units per month", aggregate: "per-month", field: "units", by: "day" };
  const rangeOf = (out: string) => /<p[^>]*data-stat-range[^>]*>([\s\S]*?)<\/p>/.exec(out)?.[0] ?? "";
  const visible = (out: string) => /aria-hidden="true">([^<]*)</.exec(rangeOf(out))?.[1];
  const precise = (out: string) => /class="sr-only">([^<]*)</.exec(rangeOf(out))?.[1];

  test("the figure keeps its fraction from an integer field, and the range names its months and their count", async () => {
    // From August to December: 5 calendar months, the first three of them empty. 12 units / 5 = 2.4, never 2.
    const out = await draw(({ ViewBody }) => (
      <ViewBody view={stat([{ ...MONTHLY, since: "2026-08-01" }])} snapshot={snapshot} />
    ));
    expect(tiles(out)[0]?.[1]).toContain(">2.4<");
    expect(visible(out)).toBe("2026-08 – 2026-12 · 5 months");
    expect(precise(out)).toBe("Average per month over 5 months, from 2026-08-01 to 2026-12-27 (3 rows)");
    expect(rangeOf(out)).toContain('title="Average per month over 5 months');
    expect(rangeOf(out)).toContain("data-stat-delta");
  });

  test("the months and days follow the date format setting", async () => {
    const out = await draw(
      ({ ViewBody }) => <ViewBody view={stat([{ ...MONTHLY, since: "2026-08-01" }])} snapshot={snapshot} />,
      snapshot,
      "day-month",
    );
    expect(visible(out)).toBe("Aug 2026 – Dec 2026 · 5 months");
    expect(precise(out)).toMatch(/^Average per month over 5 months, from .*Aug.* to .*Dec.* \(3 rows\)$/);
  });

  test("an explicit integer format still wins", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody view={stat([{ ...MONTHLY, since: "2026-08-01", format: "integer" }])} snapshot={snapshot} />
    ));
    expect(tiles(out)[0]?.[1]).toContain(">2<");
    expect(visible(out)).toContain("5 months");
  });

  test("by default the range starts on the first counted row and ends today", async () => {
    const out = await draw(({ ViewBody }) => <ViewBody view={stat([MONTHLY])} snapshot={snapshot} />);
    // November and December: 12 units / 2 months.
    expect(tiles(out)[0]?.[1]).toContain(">6<");
    expect(visible(out)).toBe("2026-11 – 2026-12 · 2 months");
  });

  test("a filter that keeps one row narrows the range to that row's month and counts the months up to today", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody view={stat([{ ...MONTHLY, filter: [{ field: "title", equals: "Hinge" }] }])} snapshot={snapshot} />
    ));
    // Hinge is dated 3 Nov: November and December make 2 months, 3 units / 2 = 1.5, from one row.
    expect(tiles(out)[0]?.[1]).toContain(">1.5<");
    expect(visible(out)).toBe("2026-11 – 2026-12 · 2 months");
    expect(precise(out)).toMatch(/\(1 row\)$/);
  });

  test("until latest ends the range on the latest counted row, not today", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody
        view={stat([{ ...MONTHLY, until: "latest", filter: [{ field: "title", equals: "Hinge" }] }])}
        snapshot={snapshot}
      />
    ));
    // Only November: one month, a single month name.
    expect(tiles(out)[0]?.[1]).toContain(">3<");
    expect(visible(out)).toBe("2026-11 · 1 month");
  });

  test("a fixed start with no row to count is a real range of nothing: 0, over its months", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody
        view={stat([{ ...MONTHLY, since: "2026-10-01", filter: [{ field: "title", equals: "Nothing" }] }])}
        snapshot={snapshot}
      />
    ));
    expect(tiles(out)[0]?.[1]).toContain(">0<");
    expect(visible(out)).toBe("2026-10 – 2026-12 · 3 months");
    expect(precise(out)).toMatch(/\(0 rows\)$/);
  });

  test("with no range (no counted row, or a start after today) the figure is a dash and no range is drawn", async () => {
    const none = await draw(({ ViewBody }) => (
      <ViewBody view={stat([{ ...MONTHLY, filter: [{ field: "title", equals: "Nothing" }] }])} snapshot={snapshot} />
    ));
    expect(tiles(none)[0]?.[1]).toContain(">—<");
    expect(none).not.toContain("data-stat-range");
    const future = await draw(({ ViewBody }) => (
      <ViewBody view={stat([{ ...MONTHLY, since: "2027-01-01" }])} snapshot={snapshot} />
    ));
    expect(tiles(future)[0]?.[1]).toContain(">—<");
    expect(future).not.toContain("data-stat-range");
  });

  test("money keeps its currency and cents; the other tiles of the view have no range", async () => {
    const out = await draw(({ ViewBody }) => (
      <ViewBody
        view={stat([
          { label: "Spent per month", aggregate: "per-month", field: "amount_eur", by: "day", since: "2026-11-01" },
          ENTRIES,
        ])}
        snapshot={snapshot}
      />
    ));
    // 1,200,135 / 2 months.
    expect(tiles(out)[0]?.[1]).toContain("€600,067.50");
    expect(count(out, "data-stat-range")).toBe(1);
  });

  test("a per-month headline shows its range once, in the header, and keeps its tone", async () => {
    const out = await draw(({ ViewChart }) => (
      <ViewChart
        view={stat([{ ...MONTHLY, since: "2026-08-01", headline: true, tone: "chart-1" }, ENTRIES])}
        snapshot={snapshot}
        heading
      />
    ));
    expect(count(out, "data-stat-range")).toBe(1);
    const header = out.slice(out.indexOf("data-view-header"), out.indexOf("data-view-stat"));
    expect(header).toContain("data-stat-headline");
    expect(header).toContain("2026-08 – 2026-12 · 5 months");
    expect(header).toContain('data-stat-tone="chart-1"');
  });

  test("the thumbnail has no room for the range", async () => {
    const out = await draw(({ ViewThumb }) => (
      <ViewThumb view={stat([{ ...MONTHLY, since: "2026-08-01" }])} snapshot={snapshot} />
    ));
    expect(tiles(out)[0]?.[1]).toContain(">2.4<");
    expect(out).not.toContain("data-stat-range");
  });

  test("a view with no rows says so and draws no tile", async () => {
    const empty = buildSnapshot(
      new Map<VaultPath, string>([
        [vaultPath(".lares/schemas/datasets/ledger.resource.json"), LEDGER],
        [vaultPath("ledger.csv"), "title,day,amount_eur,units\n"],
      ]),
    );
    const out = await draw(({ ViewChart }) => <ViewChart view={stat([MONTHLY])} snapshot={empty} heading />, empty);
    expect(out).not.toContain("data-stat-tile");
    expect(out).not.toContain("data-stat-range");
  });
});

describe("the work a render does", () => {
  /** A snapshot whose dataset counts its `viewRows` calls: core maps the dataset's rows once per call. */
  function counting() {
    const dataset = snapshot.datasets.get("ledger");
    if (dataset === undefined || dataset.rows === null) throw new Error("the fixture has no ledger rows");
    const reads = { count: 0 };
    const rows = Object.assign([...dataset.rows], {
      map(...args: Parameters<Array<unknown>["map"]>) {
        reads.count += 1;
        return Array.prototype.map.apply(this, args);
      },
    });
    const counted = { ...dataset, rows };
    return { reads, snap: { ...snapshot, datasets: new Map([["ledger", counted]]) } as typeof snapshot };
  }

  test("a stat view's header, headline and grid compute the rows once between them", async () => {
    const { reads, snap } = counting();
    const v = stat([{ ...SPENT, headline: true }, UNITS, ENTRIES]);
    const out = await draw(({ ViewChart }) => <ViewChart view={v} snapshot={snap} heading />, snap);
    expect(count(out, "data-stat-headline")).toBe(1);
    expect(reads.count).toBe(1);
  });

  test("a header with a headline reads the rows once for its count and its figures", async () => {
    const { reads, snap } = counting();
    const v = stat([{ ...SPENT, headline: true }]);
    await draw(({ ViewHeader }) => <ViewHeader view={v} snapshot={snap} heading />, snap);
    expect(reads.count).toBe(1);
  });

  test("a table view's header computes its count and nothing for stat figures", async () => {
    const { reads, snap } = counting();
    const table = view({ kind: "table", table: { columns: [{ field: "title" }] } });
    const out = await draw(({ ViewHeader }) => <ViewHeader view={table} snapshot={snap} heading />, snap);
    expect(out).toContain("3 rows from");
    expect(out).not.toContain("data-stat-");
    expect(reads.count).toBe(1);
  });
});
