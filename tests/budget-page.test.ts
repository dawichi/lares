/** The Budget page's markup over the demo ledger: nesting, sections and what is named outside the limits. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { buildSnapshot, type VaultPath } from "../template/.lares/app/core/src/index.ts";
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

async function page(change: (path: string, text: string) => string = (_, text) => text): Promise<string> {
  const files = new Map([...(await readTree(DEMO_VAULT))].map(([p, t]) => [p as VaultPath, change(p, t)]));
  // Loaded by path: the page is DOM code, which this folder's TypeScript project doesn't type.
  const ui = join(import.meta.dir, UI);
  const { createElement } = await import(Bun.resolveSync("react", ui));
  const { renderToStaticMarkup } = await import(Bun.resolveSync("react-dom/server", ui));
  const { BudgetPage } = await import(join(ui, "src/views/Budget.tsx"));
  const { TooltipProvider } = await import(join(ui, "src/components/ui/tooltip.tsx"));
  const { EMPTY_SETTINGS, SettingsProvider } = await import(join(ui, "src/settings.tsx"));
  const settings = { initial: EMPTY_SETTINGS, brainScope: null };
  const element = createElement(BudgetPage, { snapshot: buildSnapshot(files), today: "2026-12-07" });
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
