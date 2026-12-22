/**
 * Settings (spec/ui.md, Settings): quick UI preferences, saved by the app on this computer, outside the brain.
 * Each one can also become a prompt for the user's agent to save it in the vault (`dashboard.preferences` in
 * `.lares/manifest.yaml`), which the dashboard only reads.
 */
import {
  HIDEABLE_PAGES,
  type HideablePage,
  PREFERENCES,
  type PreferenceKey,
  type Preferences,
  readSidebar,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
} from "@lares/core";
import Ellipsis from "lucide-react/icons/ellipsis";
import Minus from "lucide-react/icons/minus";
import Monitor from "lucide-react/icons/monitor";
import Moon from "lucide-react/icons/moon";
import Plus from "lucide-react/icons/plus";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Save from "lucide-react/icons/save";
import Sun from "lucide-react/icons/sun";
import { type ReactNode, useState } from "react";
import { PageHeader, Segmented, type SegmentOption } from "../components/common.tsx";
import { PromptButton, PromptDialog } from "../components/PromptDialog.tsx";
import { SidebarAction } from "../components/SidebarAction.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { NativeSelect } from "../components/ui/input.tsx";
import { formatDate } from "../dates.ts";
import { DESKTOP } from "../ipc.ts";
import { PAGE_LABELS } from "../lib/sidebar-model.ts";
import { availablePages, type StartOption, startOptions, startRoute } from "../lib/start-route.ts";
import { useSettings } from "../settings.tsx";
import { useVault } from "../vault.tsx";

const EXAMPLE_DATE = "2026-12-08";

const LABELS: { readonly [K in PreferenceKey]: Readonly<Record<Preferences[K], string>> } = {
  theme: { system: "System", light: "Light", dark: "Dark" },
  density: { comfortable: "Comfortable", compact: "Compact" },
  date_format: {
    iso: formatDate(EXAMPLE_DATE, "iso"),
    "day-month": formatDate(EXAMPLE_DATE, "day-month"),
    "month-day": formatDate(EXAMPLE_DATE, "month-day"),
  },
  week_start: { monday: "Monday", sunday: "Sunday" },
  agenda_view: { list: "List", board: "Board", calendar: "Calendar" },
  agenda_range: { "7": "7 days", "30": "30 days", "90": "90 days" },
  source_references: { hidden: "Hidden", shown: "Shown" },
};

const ICONS: Partial<Record<string, ReactNode>> = {
  system: <Monitor aria-hidden="true" />,
  light: <Sun aria-hidden="true" />,
  dark: <Moon aria-hidden="true" />,
};

const DESCRIPTIONS: Record<PreferenceKey, string> = {
  theme: "Light or dark, or follow the system. Both meet WCAG AA contrast.",
  density: "The height of list and table rows.",
  date_format: "How dates are written everywhere in the dashboard.",
  week_start: "The first column of the Agenda calendar.",
  agenda_view: "What the Agenda opens with.",
  agenda_range: "How far ahead the Agenda list and board look.",
  source_references: "Show file and line references (loops.md:10) in rows. They are always in each row's menu.",
};

const GROUPS: readonly { readonly title: string; readonly keys: readonly PreferenceKey[] }[] = [
  { title: "Appearance", keys: ["theme", "density"] },
  { title: "Dates", keys: ["date_format", "week_start"] },
  { title: "Agenda", keys: ["agenda_view", "agenda_range"] },
  { title: "Details", keys: ["source_references"] },
];

/**
 * The desktop window's zoom for this brain (docs/operations/sidebar-settings.md, "Desktop zoom"). Not in web mode:
 * the browser keeps its own zoom there. The window zooms when the choice is saved, so a failed save leaves it where it was.
 */
function ZoomSetting() {
  const { zoom, zoomAvailable, zoomBy } = useSettings();
  if (!DESKTOP) return null;
  return (
    <li
      className="grid gap-x-6 gap-y-3 border-b px-5 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
      data-zoom-setting=""
    >
      <div className="min-w-0">
        <p className="font-medium">Zoom</p>
        <p className="text-[0.8125rem] text-muted-foreground">
          {zoomAvailable
            ? "Make this brain's window larger or smaller, from 50% to 200%. Command (Ctrl on Linux and Windows) with +, − or 0 does the same from the keyboard."
            : "This brain can't be told apart right now, so its zoom is off."}
        </p>
        {zoom !== ZOOM_DEFAULT && (
          <p className="mt-1.5">
            <Badge tone="primary" className="font-normal">
              Set on this computer
            </Badge>
          </p>
        )}
      </div>
      <fieldset aria-label="Zoom" className="m-0 flex min-w-0 items-center gap-1.5 border-0 p-0">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Zoom out"
          data-zoom-action="out"
          disabled={!zoomAvailable || zoom <= ZOOM_MIN}
          onClick={() => zoomBy("out")}
        >
          <Minus aria-hidden="true" size={16} />
        </Button>
        <output data-zoom-value="" className="min-w-[4.5ch] text-center text-sm font-medium tabular-nums">
          {zoom}%
        </output>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Zoom in"
          data-zoom-action="in"
          disabled={!zoomAvailable || zoom >= ZOOM_MAX}
          onClick={() => zoomBy("in")}
        >
          <Plus aria-hidden="true" size={16} />
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-zoom-action="reset"
          disabled={!zoomAvailable || zoom === ZOOM_DEFAULT}
          onClick={() => zoomBy("reset")}
        >
          <RotateCcw aria-hidden="true" />
          Reset
        </Button>
      </fieldset>
    </li>
  );
}

function Preference<K extends PreferenceKey>(props: { readonly name: K }) {
  const { preferences, local, vault, set } = useSettings();
  const [prompt, setPrompt] = useState(false);
  const { name } = props;
  const values = PREFERENCES[name].values as unknown as readonly Preferences[K][];
  const options: SegmentOption<Preferences[K]>[] = values.map((value) => ({
    value,
    label: LABELS[name][value],
    ...(ICONS[value] !== undefined ? { icon: ICONS[value] } : {}),
  }));
  const vaultValue = vault[name];
  const localValue = local[name];
  return (
    <li
      className="grid gap-x-6 gap-y-3 border-b px-5 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_auto_2rem] md:items-center"
      data-preference={name}
    >
      <div className="min-w-0">
        <p className="font-medium">{PREFERENCES[name].label}</p>
        <p className="text-[0.8125rem] text-muted-foreground">{DESCRIPTIONS[name]}</p>
        {(vaultValue !== undefined || localValue !== undefined) && (
          <p className="mt-1.5 flex flex-wrap gap-1.5">
            {vaultValue !== undefined && (
              <Badge tone="outline" className="font-normal">
                Brain default: {LABELS[name][vaultValue as Preferences[K]]}
              </Badge>
            )}
            {localValue !== undefined && (
              <Badge tone="primary" className="font-normal">
                Set on this computer
              </Badge>
            )}
          </p>
        )}
      </div>
      <Segmented
        label={PREFERENCES[name].label}
        size="sm"
        value={preferences[name] as Preferences[K]}
        onChange={(value) => set(name, value)}
        options={options}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`More for ${PREFERENCES[name].label}`}>
            <Ellipsis aria-hidden="true" size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setPrompt(true)}>
            <Save aria-hidden="true" />
            Save to the brain…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={localValue === undefined} onSelect={() => set(name, undefined)}>
            <RotateCcw aria-hidden="true" />
            {vaultValue !== undefined ? "Use the brain default" : "Reset to default"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PromptDialog
        target={{ kind: "preferences", values: { [name]: preferences[name] } }}
        open={prompt}
        onOpenChange={setPrompt}
      />
    </li>
  );
}

const PAGE_HINTS: Readonly<Record<HideablePage, string>> = {
  daily: "Today's page.",
  agenda: "What is coming up.",
  views: "Every chart and table.",
  areas: "The brain's areas.",
  budget: "Needs the finance-ledger module.",
  knowledge: "Search and notes.",
  data: "The raw tables.",
  issues: "Problems in the brain's data.",
  changes: "The history of changes.",
};

/**
 * Sidebar pages and the page the dashboard opens on, for this brain on this computer (docs/operations/
 * sidebar-settings.md). Hiding a page only takes it out of the sidebar: it stays reachable by its address and by
 * search. Settings and Hide brain are not on the list, so they can't be lost.
 */
function SidebarSettings() {
  const { state } = useVault();
  const { hiddenPages, startPage, brainScope, setHiddenPages, setStartPage, restoreBrainDefaults } = useSettings();
  const ready = state.kind === "ready" ? state : null;
  const ledger = ready?.snapshot.modules.has("finance-ledger") === true;
  const pages = availablePages(ledger);
  const brainHidden = ready === null ? [] : readSidebar(ready.snapshot.manifest).hide;
  const hidden: readonly string[] = hiddenPages ?? brainHidden;
  const options: StartOption[] =
    ready === null ? [] : startOptions({ snapshot: ready.snapshot, files: ready.files, ledger });
  const lost =
    startPage !== undefined &&
    ready !== null &&
    startRoute(startPage, { snapshot: ready.snapshot, files: ready.files, ledger }) === null;
  const off = ready === null || brainScope.kind !== "ready";
  const local = hiddenPages !== undefined || startPage !== undefined;
  const toggle = (page: HideablePage, shown: boolean) => {
    // From every hideable page, not only the listed ones: a page this brain can't show right now (Budget without
    // its module) stays hidden, so it is hidden again when the module comes back.
    setHiddenPages(HIDEABLE_PAGES.filter((p) => (p === page ? !shown : hidden.includes(p))));
  };
  return (
    <section aria-labelledby="settings-sidebar" id="settings-sidebar-section" data-sidebar-settings="">
      <h2 id="settings-sidebar" className="mb-2.5 text-sm font-semibold">
        Sidebar and start page
      </h2>
      <Card className="grid gap-5 p-5">
        <p className="text-[0.8125rem] text-muted-foreground">
          For this brain, on this computer. A page you hide leaves the sidebar but stays reachable by its address and by
          search. Settings and Hide brain always stay.
          {brainScope.kind === "unavailable"
            ? " This brain can't be told apart right now, so these choices are off."
            : ""}
        </p>
        <fieldset className="grid gap-2" disabled={off}>
          <legend className="mb-1 flex flex-wrap items-center gap-2 font-medium">
            Pages in the sidebar
            {hiddenPages !== undefined ? (
              <Badge tone="primary" className="font-normal">
                Set on this computer
              </Badge>
            ) : (
              brainHidden.length > 0 && (
                <Badge tone="outline" className="font-normal">
                  Brain default: {brainHidden.length} hidden
                </Badge>
              )
            )}
          </legend>
          <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {pages.map((page) => (
              <li key={page}>
                <label className="inline-flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={!hidden.includes(page)}
                    data-sidebar-page={page}
                    onChange={(event) => toggle(page, event.currentTarget.checked)}
                  />
                  <span>
                    {PAGE_LABELS[page]}
                    <span className="block text-xs text-muted-foreground">{PAGE_HINTS[page]}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <div className="grid gap-1.5">
          <label htmlFor="settings-start-page" className="flex flex-wrap items-center gap-2 font-medium">
            Start page
            {startPage !== undefined && (
              <Badge tone="primary" className="font-normal">
                Set on this computer
              </Badge>
            )}
          </label>
          <NativeSelect
            className="w-full max-w-sm"
            id="settings-start-page"
            data-start-page=""
            disabled={off}
            value={startPage !== undefined && !lost ? startPage : ""}
            onChange={(event) => setStartPage(event.currentTarget.value === "" ? undefined : event.currentTarget.value)}
          >
            <option value="">The brain's own start page</option>
            {(["Pages", "Areas", "Groups", "Views"] as const).map(
              (group) =>
                options.some((o) => o.group === group) && (
                  <optgroup key={group} label={group}>
                    {options
                      .filter((o) => o.group === group)
                      .map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                  </optgroup>
                ),
            )}
          </NativeSelect>
          <p className="text-[0.8125rem] text-muted-foreground">
            {lost
              ? "The page you chose is no longer in this brain, so its own start page opens."
              : "What opens when you start the dashboard. An area can open on any of its tabs."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={off || !local} onClick={restoreBrainDefaults}>
            <RotateCcw aria-hidden="true" />
            Restore defaults
          </Button>
          <SidebarAction route="settings" label="Sidebar" action="customize" />
        </div>
      </Card>
    </section>
  );
}

export function SettingsPage() {
  const { preferences, vaultIgnored, persistence } = useSettings();
  const { state } = useVault();
  return (
    <>
      <PageHeader
        title="Settings"
        description="Saved on this computer, outside the brain"
        lead="Save them to the brain to version them with it: each setting's menu, or Save all."
        actions={
          state.kind === "ready" ? (
            <PromptButton
              label="Save all to the brain"
              icon={<Save aria-hidden="true" size={16} strokeWidth={1.75} />}
              target={{ kind: "preferences", values: preferences }}
            />
          ) : undefined
        }
      />
      <div className="flex flex-col gap-6">
        <Card className="grid gap-3 p-5">
          <h2 className="font-semibold">Make this space yours</h2>
          <p className="text-sm text-muted-foreground">
            Ask your agent to change the name, start page, menus or the entire layout. Your brain keeps working without
            this dashboard.
          </p>
          <div className="flex flex-wrap gap-2">
            <PromptButton label="Personalize" target={{ kind: "personalize" }} />
            <PromptButton label="Review my workflow" target={{ kind: "evolve" }} />
          </div>
          <p className="text-xs text-muted-foreground">Built on Lares · Nothing is sent when you open a prompt.</p>
        </Card>
        <SidebarSettings />
        {GROUPS.map((group) => (
          <section key={group.title} aria-labelledby={`settings-${group.title}`}>
            <h2 id={`settings-${group.title}`} className="mb-2.5 text-sm font-semibold">
              {group.title}
            </h2>
            <Card className="overflow-hidden">
              <ul>
                {group.keys.map((key) => (
                  <Preference key={key} name={key} />
                ))}
                {group.title === "Appearance" && <ZoomSetting />}
              </ul>
            </Card>
          </section>
        ))}
        <div className="flex flex-col gap-1 text-[0.8125rem] text-muted-foreground">
          <p role="status" data-settings-status="">
            {persistence === "failed"
              ? "Couldn't save on this computer: your choices apply until the dashboard closes."
              : persistence === "saved"
                ? "Saved on this computer."
                : "Changes are saved on this computer as you make them."}
          </p>
          {vaultIgnored.length > 0 && (
            <p>
              The brain's <code className="font-mono">dashboard.preferences</code> has values the dashboard ignores:{" "}
              {vaultIgnored.join(", ")}.
            </p>
          )}
        </div>
      </div>
    </>
  );
}
