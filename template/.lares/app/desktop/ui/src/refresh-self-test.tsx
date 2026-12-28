/**
 * Self-test for what Refresh and a narrow window do (issue 22), in the real page: a record sheet that stays open
 * while its file changes (it shows the new values, follows its row when the row moves, and closes when the record is
 * gone), and the navigation panel of a narrow window, which closes when a page is chosen but not when a group is
 * opened. It mounts the production components (`ViewBody` with its record sheet, `SidebarProvider` and `Sidebar`)
 * into a temporary fixture in the live document, over a small made-up dataset held in memory, and removes it again.
 * The narrow window is a stand-in for `window.matchMedia` while the fixture is mounted, because a page cannot resize
 * its own window. It reads nothing from the vault and writes nothing; a click on a link in the fixture is stopped
 * from navigating, so the walkthrough stays on its page. The record sheet's history asks the app for the Git log
 * as it always does; what the log says is not checked here (test/history-refresh.test.tsx covers it).
 * `checkRefreshAndNavigation()` returns the same `{ name, ok, detail }` records as the other self-tests and is meant to
 * be called by the built web and desktop walkthrough (self-test.ts, `checkViews`, after the chart lifecycle checks).
 */
import { buildSnapshot, type VaultPath, type ViewRecord, vaultPath } from "@lares/core";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Sidebar, SidebarProvider, SidebarTrigger } from "./components/ui/sidebar.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { EMPTY_SETTINGS, SettingsProvider } from "./settings.tsx";
import { VaultContext, type VaultState } from "./vault.tsx";
import { ViewBody } from "./views/ViewKinds.tsx";

export interface RefreshCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const FIXTURE = "data-refresh-fixture";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until<T>(probe: () => T | null | undefined | false): Promise<T | null> {
  for (let i = 0; i < 100; i++) {
    const value = probe();
    if (value !== null && value !== undefined && value !== false) return value;
    await sleep(30);
  }
  return null;
}

/** A click on a link in the fixture or in the panel it opens must not take the walkthrough to another page. */
function guardLinks(): () => void {
  const guard = (event: MouseEvent) => {
    const target = event.target;
    if (target instanceof Element && target.closest(`a[${FIXTURE}-link]`) !== null) event.preventDefault();
  };
  document.addEventListener("click", guard);
  return () => document.removeEventListener("click", guard);
}

// ---------------------------------------------------------------------------------------------------------------
// The record sheet over a made-up dataset.
// ---------------------------------------------------------------------------------------------------------------

const DATASET = ".lares/schemas/datasets/example-games.resource.json";
const CSV = "areas/example/games.csv";

const VIEW: ViewRecord = {
  name: "example-games",
  path: vaultPath(".lares/views/example-games.view.yaml"),
  title: "Example games",
  placement: "page",
  source: { dataset: "example-games" },
  kind: "table",
  table: { columns: [{ field: "title" }, { field: "hours" }] },
};

/** A ready vault state whose CSV holds `rows` (title, hours), one per line. */
function stateWith(rows: readonly (readonly [string, number])[]): VaultState {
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
    [vaultPath(CSV), `title,hours\n${rows.map(([title, hours]) => `${title},${hours}`).join("\n")}\n`],
  ]);
  return {
    kind: "ready",
    snapshot: buildSnapshot(files),
    files,
    documents: new Set<string>(),
    name: "Example",
    today: "2026-12-27",
    checked: 0,
  };
}

const sheet = () => document.querySelector<HTMLElement>("[data-record-sheet]");
/** The record's own fields, without the history below them (which reads the Git log and says whatever it says). */
const fields = () => sheet()?.querySelector("[data-record-fields]")?.textContent ?? "";

async function checkRecordSheet(): Promise<RefreshCheck[]> {
  const host = document.createElement("div");
  host.setAttribute(FIXTURE, "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;";
  document.body.append(host);
  const root = createRoot(host);
  const show = (state: VaultState) =>
    flushSync(() =>
      root.render(
        <VaultContext.Provider value={{ state, reload: () => {} }}>
          <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
            <TooltipProvider delayDuration={300}>
              {state.kind === "ready" && <ViewBody view={VIEW} snapshot={state.snapshot} />}
            </TooltipProvider>
          </SettingsProvider>
        </VaultContext.Provider>,
      ),
    );
  const checks: RefreshCheck[] = [];
  const add = (name: string, problem: string | null, ok: string) =>
    checks.push({ name, ok: problem === null, detail: problem ?? ok });
  try {
    show(
      stateWith([
        ["Tidewright", 3],
        ["Lanternfall", 8],
        ["Moss Court", 5],
      ]),
    );
    await sleep(30);
    const open = Array.from(host.querySelectorAll<HTMLElement>("[data-open-record]")).find(
      (b) => b.textContent === "Lanternfall",
    );
    open?.click();
    const opened = await until(() => fields().includes("Lanternfall"));
    add(
      "A record opened from a view shows the file",
      opened === null ? "the record sheet did not open" : null,
      "opened",
    );

    // The file changes while the sheet is open: a row is added above and the record's hours are edited.
    show(
      stateWith([
        ["Tidewright", 3],
        ["Cinder Arch", 1],
        ["Lanternfall", 12],
        ["Moss Court", 5],
      ]),
    );
    const updated = await until(() => fields().includes("12"));
    add(
      "An open record shows its new values after a refresh",
      updated === null || !fields().includes("Lanternfall") ? `the sheet shows: ${fields().slice(0, 120)}` : null,
      "the edited row and its new hours",
    );

    // The record is deleted: the sheet closes instead of showing the row that took its place.
    show(
      stateWith([
        ["Tidewright", 3],
        ["Cinder Arch", 1],
        ["Moss Court", 5],
      ]),
    );
    const closed = await until(() => sheet() === null);
    add(
      "An open record that is gone closes its sheet",
      closed === null ? `the sheet still shows: ${fields().slice(0, 120)}` : null,
      "closed",
    );
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
  return checks;
}

// ---------------------------------------------------------------------------------------------------------------
// The navigation panel of a narrow window.
// ---------------------------------------------------------------------------------------------------------------

const panel = () => document.querySelector<HTMLElement>('[role="dialog"] nav[data-sidebar][aria-label="Fixture"]');

/** A `matchMedia` for a window that is always narrow. */
const narrow = (query: string): MediaQueryList =>
  ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList;

async function checkNarrowNavigation(): Promise<RefreshCheck[]> {
  const original = window.matchMedia;
  const stopGuard = guardLinks();
  const host = document.createElement("div");
  host.setAttribute(FIXTURE, "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;";
  document.body.append(host);
  window.matchMedia = narrow;
  const root = createRoot(host);
  const nav: ReactNode = (
    <SidebarProvider open onOpenChange={() => {}}>
      <SidebarTrigger />
      <Sidebar label="Fixture">
        <button type="button" data-fixture-group="">
          Group
        </button>
        <a href="#/fixture-page" {...{ [`${FIXTURE}-link`]: "" }}>
          Page
        </a>
      </Sidebar>
    </SidebarProvider>
  );
  const checks: RefreshCheck[] = [];
  const add = (name: string, problem: string | null, ok: string) =>
    checks.push({ name, ok: problem === null, detail: problem ?? ok });
  try {
    flushSync(() => root.render(nav));
    const trigger = await until(() => host.querySelector<HTMLElement>("button[aria-label='Open navigation']"));
    if (!trigger) throw new Error("Missing narrow navigation trigger");
    trigger.click();
    const opened = await until(() => panel());
    if (opened === null) {
      add("The navigation opens on a narrow window", "the panel did not open", "");
      return checks;
    }
    // A button that only shows a group's pages keeps the panel open.
    const group = opened.querySelector<HTMLElement>("[data-fixture-group]");
    if (!group) throw new Error("Missing fixture group");
    group.click();
    await sleep(150);
    add(
      "The narrow navigation stays open when a group is opened",
      panel() === null ? "the panel closed" : null,
      "open",
    );
    // Choosing a page closes it.
    const page = opened.querySelector<HTMLElement>(`a[${FIXTURE}-link]`);
    if (!page) throw new Error("Missing fixture page");
    page.click();
    const closed = await until(() => panel() === null);
    add(
      "The narrow navigation closes when a page is chosen",
      closed === null ? "the panel stayed open" : null,
      "closed",
    );
  } finally {
    flushSync(() => root.unmount());
    window.matchMedia = original;
    stopGuard();
    host.remove();
  }
  return checks;
}

/** The checks, each caught on its own so one that throws is a failed check and the rest still run. */
export async function checkRefreshAndNavigation(): Promise<RefreshCheck[]> {
  const out: RefreshCheck[] = [];
  for (const [name, run] of [
    ["Record sheet refresh", checkRecordSheet],
    ["Narrow navigation", checkNarrowNavigation],
  ] as const) {
    try {
      out.push(...(await run()));
    } catch (error) {
      out.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}
