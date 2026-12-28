/** The Budget page's markup over the demo ledger: nesting, sections and what is named outside the limits. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { budget, buildSnapshot, type VaultPath } from "../template/.lares/app/core/src/index.ts";
import { DEMO_VAULT, readTree } from "./helpers.ts";

const UI = "../template/.lares/app/desktop/ui";
const stub = globalThis as { window?: unknown };
const before = stub.window;
// ipc.ts decides desktop or web from the page's origin when it loads: stand in for the desktop app's.
beforeAll(() => {
  stub.window = { location: { protocol: "tauri:", host: "localhost", hash: "" }, __TAURI__: { core: {} } };
});
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});

async function page(
  change: (path: string, text: string) => string = (_, text) => text,
  today = "2026-12-07",
): Promise<string> {
  const files = new Map([...(await readTree(DEMO_VAULT))].map(([p, t]) => [p as VaultPath, change(p, t)]));
  // Loaded by path: the page is DOM code, which this folder's TypeScript project doesn't type.
  const ui = join(import.meta.dir, UI);
  const { createElement } = await import(Bun.resolveSync("react", ui));
  const { renderToStaticMarkup } = await import(Bun.resolveSync("react-dom/server", ui));
  const { BudgetPage } = await import(join(ui, "src/views/Budget.tsx"));
  const { TooltipProvider } = await import(join(ui, "src/components/ui/tooltip.tsx"));
  const { EMPTY_SETTINGS, SettingsProvider } = await import(join(ui, "src/settings.tsx"));
  const settings = { initial: EMPTY_SETTINGS, brainScope: null };
  const element = createElement(BudgetPage, { snapshot: buildSnapshot(files), today });
  return renderToStaticMarkup(createElement(SettingsProvider, settings, createElement(TooltipProvider, null, element)));
}
const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([^<]+)/g)].map((m) => m[1]);

test("sub-limits are nested in their budget, with the rest named, and fixed costs apart", async () => {
  const html = await page();
  expect(headings(html).slice(0, 2)).toEqual(["Variable", "Fixed"]);
  const leisure = html.slice(html.indexOf('data-budget="leisure"'), html.indexOf("Everything else in Leisure"));
  expect(leisure).toContain('aria-label="Inside Leisure"');
  expect(leisure).toContain('data-budget="play"');
  expect(leisure).toContain('data-category="eating-out"');
  expect(html.indexOf('data-budget="housing"')).toBeGreaterThan(html.indexOf(">Fixed<"));
});

test("without budgets there is one list, as before", async () => {
  const html = await page((path, text) =>
    /budgets\.csv$|budget-limits\.csv$/.test(path)
      ? `${text.split("\n")[0]}\n`
      : path.endsWith("finance-ledger/data/categories.csv")
        ? text.replace(/,[a-z]+$/gm, (end) => (end === ",budget" ? end : ","))
        : text,
  );
  expect(headings(html)[0]).toBe("Limits");
  expect(html).not.toContain("data-budget=");
  expect(html).not.toContain("data-inside");
});

test("an excluded budget's spending is named apart from the spending outside any limit", async () => {
  const html = await page((path, text) =>
    path.endsWith("/budgets.csv")
      ? `${text}work,Work,EUR,,excluded\n`
      : path.endsWith("finance-ledger/data/categories.csv")
        ? text.replace(/^(business-tools,Business tools,expense),.*$/m, "$1,,,work")
        : text,
  );
  expect(/<p data-excluded="">([^<]+)/.exec(html)?.[1]).toMatch(
    /^Not budgeted on purpose this month: €[\d.]+ \(Business tools €[\d.]+\)\.$/,
  );
  expect(html).not.toContain("data-unlimited");
});

/** The summary tile with this label, as text: its value, then its detail. */
function tile(html: string, label: string): string {
  const card = html.split('data-budget-tile=""').find((part) => part.includes(`>${label}</p>`)) ?? "";
  return [...card.slice(0, card.indexOf("</div>")).matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]).join(" | ");
}

// March 2026 has one exceptional expense, the 382.00 of annual car cover.
const MARCH = "2026-04-10";
const withRefund = (amount: string) => (path: string, text: string) =>
  path.endsWith("finance-ledger/data/transactions.csv") && amount !== ""
    ? `${text.trimEnd()}\nT-9001,ACC-05,2026-03-25,${amount},Cover refund,car-care,,true,,,Robin,\n`
    : text;

test("an exceptional refund lowers the Exceptional tile and leaves the figure without it as it was", async () => {
  // Refund of nothing, part of it, and all of it: the month without exceptional spending is 2,287.38 each time.
  const rows = [
    ["", "€382.00", "1 one-off expense; without: €2,287.38"],
    ["100.00", "€282.00", "2 one-off transactions; without: €2,287.38"],
    ["382.00", "€0.00", "2 one-off transactions; without: €2,287.38"],
  ] as const;
  for (const [refund, value, detail] of rows) {
    expect(tile(await page(withRefund(refund), MARCH), "Exceptional")).toBe(`Exceptional | ${value} | ${detail}`);
  }
});

test("a limit names an exceptional refund as money back, not as spending", async () => {
  const html = await page(withRefund("100.00"), MARCH);
  const note = /<p[^>]*data-exceptional="">.*?<\/p>/s.exec(html)?.[0].replace(/<[^>]+>/g, "") ?? "";
  expect(note).toContain("Cover refund (+€100.00)");
  expect(note).toContain("Annual cover from Redspindle Mutual (€382.00)");
});

test("the month points behind the trend and the bars net an exceptional refund too", async () => {
  const files = new Map(
    [...(await readTree(DEMO_VAULT))].map(([p, text]) => [p as VaultPath, withRefund("100.00")(p, text)]),
  );
  const snapshot = buildSnapshot(files);
  const { monthPoints } = await import(join(import.meta.dir, UI, "src/views/Budget.tsx"));
  const line = budget(snapshot, { month: "2026-03" }).lines.find((l) => l.id === "car-care");
  const march = monthPoints(snapshot, line, {}).find((p: { month: string }) => p.month === "2026-03");
  expect(march).toMatchObject({ spent: 282, exceptional: 282, oneOffs: 2 });
});
