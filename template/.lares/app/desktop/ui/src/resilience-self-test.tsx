/**
 * Self-test for how the dashboard shows a failure, in the real page (bun's server rendering never runs an error
 * boundary). It mounts the production components into a temporary fixture and removes it again:
 * - view cards where one really throws while rendering (a made-up table view with no `columns`, which the schema
 *   would refuse) beside healthy ones: only that card is replaced by its message, and a new snapshot tries again;
 * - the shell over a state with a folder that couldn't be listed: the warning is in the page column, above the
 *   page's content, and it goes away when nothing is missing.
 * Everything is made up and held in memory: it reads nothing from the vault and writes nothing.
 */
import { buildSnapshot, type VaultPath, type ViewRecord, vaultPath } from "@lares/core";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Shell } from "./components/Shell.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { EMPTY_SETTINGS, SettingsProvider } from "./settings.tsx";
import { VaultContext, type VaultState } from "./vault.tsx";
import { StatTableCard, ViewChart } from "./views/ViewKinds.tsx";

export interface ResilienceCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

type ReadyState = Extract<VaultState, { kind: "ready" }>;

const DATASET = ".lares/schemas/datasets/example-games.resource.json";
const CSV = "areas/example/games.csv";

function view(name: string, title: string): ViewRecord {
  return {
    name,
    path: vaultPath(`.lares/views/${name}.view.yaml`),
    title,
    placement: "page",
    source: { dataset: "example-games" },
    kind: "table",
    table: { columns: [{ field: "title" }, { field: "hours" }] },
  };
}

const HEALTHY = view("example-healthy", "Healthy games");
const MENDED = view("example-broken", "Broken games");
/** Throws a TypeError inside the table's render. */
const BROKEN = { ...MENDED, table: {} } as ViewRecord;
const STAT: ViewRecord = {
  name: "example-totals",
  path: vaultPath(".lares/views/example-totals.view.yaml"),
  title: "Example totals",
  placement: "page",
  source: { dataset: "example-games" },
  kind: "stat",
  stat: { tiles: [{ label: "Games", aggregate: "count" }] },
};

/** A new ready state, and so a new snapshot, on every call. */
function ready(missing: readonly string[] = []): ReadyState {
  const files = new Map<VaultPath, string>([
    [
      vaultPath(DATASET),
      JSON.stringify({
        name: "example-games",
        path: CSV,
        schema: {
          fields: [
            { name: "title", type: "string" },
            { name: "hours", type: "number" },
          ],
        },
      }),
    ],
    [vaultPath(CSV), "title,hours\nLanternfall,8\n"],
  ]);
  return {
    kind: "ready",
    snapshot: buildSnapshot(files),
    files,
    documents: new Set<string>(),
    name: "Example",
    today: "2026-12-27",
    checked: 0,
    missing,
  };
}

/** Mounts into an off-screen fixture that still has a layout, runs the checks, and removes it. */
function fixture(run: (host: HTMLElement, show: (state: ReadyState, children: ReactNode) => void) => void): void {
  const host = document.createElement("div");
  host.setAttribute("data-resilience-fixture", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;width:1200px;visibility:hidden;";
  document.body.append(host);
  const root = createRoot(host);
  try {
    run(host, (state, children) =>
      flushSync(() =>
        root.render(
          <VaultContext.Provider value={{ state, reload: () => {} }}>
            <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
              <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
            </SettingsProvider>
          </VaultContext.Provider>,
        ),
      ),
    );
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

const check = (name: string, ok: boolean, passed: string, seen: string): ResilienceCheck => ({
  name,
  ok,
  detail: ok ? passed : seen.slice(0, 200),
});

function checkThrowingCards(): ResilienceCheck[] {
  const checks: ResilienceCheck[] = [];
  fixture((host, show) => {
    const cards = (state: ReadyState, broken: ViewRecord) =>
      show(
        state,
        <>
          <div data-case="broken">
            <ViewChart view={broken} snapshot={state.snapshot} heading />
          </div>
          <div data-case="sibling">
            <ViewChart view={HEALTHY} snapshot={state.snapshot} heading />
          </div>
          <div data-case="card">
            <StatTableCard stat={STAT} table={broken} snapshot={state.snapshot} />
          </div>
        </>,
      );
    const slot = (name: string) => host.querySelector<HTMLElement>(`[data-case="${name}"]`);
    const alertOf = (name: string) => slot(name)?.querySelector('[role="alert"]')?.textContent ?? "";
    const rowsOf = (name: string) => slot(name)?.querySelectorAll("[data-view-row]").length ?? 0;
    const seen = () => host.textContent ?? "";

    const state = ready();
    cards(state, BROKEN);
    checks.push(
      check(
        "A view that throws shows its own message in its place",
        alertOf("broken").includes('The view "Broken games" couldn\'t be shown.') &&
          alertOf("broken").includes("TypeError") &&
          rowsOf("broken") === 0,
        "the message names the view and the error",
        seen(),
      ),
      check(
        "The view beside a throwing one still shows its rows",
        rowsOf("sibling") === 1 && alertOf("sibling") === "" && (slot("sibling")?.textContent ?? "").includes("8"),
        "one row, no message",
        seen(),
      ),
      check(
        "A stat and table card with a throwing table is replaced by one message",
        alertOf("card").includes('The view "Example totals" couldn\'t be shown.') &&
          slot("card")?.querySelector("[data-page-card]") === null &&
          host.querySelectorAll('[role="alert"]').length === 2,
        "the card says so, and no other view does",
        `${host.querySelectorAll('[role="alert"]').length} alerts; card: ${slot("card")?.textContent}`,
      ),
    );

    cards(ready(), MENDED);
    checks.push(
      check(
        "A new snapshot draws a view that had failed",
        host.querySelector('[role="alert"]') === null && rowsOf("broken") === 1 && rowsOf("card") === 1,
        "both show their rows",
        seen(),
      ),
    );
  });
  return checks;
}

function checkIncompleteWarning(): ResilienceCheck[] {
  const checks: ResilienceCheck[] = [];
  fixture((host, show) => {
    const shell = (state: ReadyState) =>
      show(
        state,
        <Shell route={{ view: "settings" }}>
          <h1 data-fixture-content="">Fixture page</h1>
        </Shell>,
      );
    const warning = () => host.querySelector<HTMLElement>('[role="alert"]');
    const content = () => host.querySelector<HTMLElement>("[data-fixture-content]");

    shell(ready(["work"]));
    const alert = warning();
    const page = content();
    const refresh = host.querySelector<HTMLElement>('button[aria-label="Refresh"]');
    const box = alert?.getBoundingClientRect();
    const below = page?.getBoundingClientRect();
    const placed =
      alert !== null &&
      page !== null &&
      refresh !== null &&
      alert.closest("[data-route]")?.contains(page) === true &&
      (refresh.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (alert.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      box !== undefined &&
      below !== undefined &&
      box.height > 0 &&
      box.bottom <= below.top;
    checks.push(
      check(
        "The missing-data warning is in the page column, above the page's content",
        placed && (alert?.textContent ?? "").includes("Folders that can't be read: work"),
        "below Refresh, above the content, naming the folder",
        alert === null
          ? "no warning"
          : `warning ${JSON.stringify(box)}, content ${JSON.stringify(below)}: ${alert.textContent}`,
      ),
    );

    shell(ready());
    checks.push(
      check(
        "The missing-data warning goes away when every folder can be read",
        warning() === null && content() !== null,
        "no warning, the page stays",
        host.textContent ?? "",
      ),
    );
  });
  return checks;
}

/** The checks, each group caught on its own so one that throws is a failed check and the other still runs. */
export async function checkFailureHandling(): Promise<ResilienceCheck[]> {
  const out: ResilienceCheck[] = [];
  for (const [name, run] of [
    ["Throwing view cards", checkThrowingCards],
    ["Missing-data warning", checkIncompleteWarning],
  ] as const) {
    try {
      out.push(...run());
    } catch (error) {
      out.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}
