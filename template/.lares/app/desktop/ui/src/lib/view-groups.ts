/**
 * How the Views page groups its cards (spec/ui.md, Views): the standalone views (on their own page) first, then one
 * group per area that has views, in the order the areas are given, each group listing its views tab by tab in the
 * order the area's own tab strip shows them. The page's search and type filter, and which area groups are open, are
 * decided here too. Every view lands in exactly one group, once: a view placed on an area the vault
 * doesn't have (or on a tab the area page doesn't show) is still listed, just without a link to a page that would
 * not show it. Pure: no manifest, no DOM.
 */
import { type AreaTab, areaTabs, type VaultSnapshot, type ViewRecord, viewSourceName } from "@lares/core";
import type { Route } from "../router.ts";
import type { Area } from "./vault-model.ts";

export interface ViewTabRef {
  readonly slug: string;
  readonly label: string;
}

export interface GroupedView {
  readonly view: ViewRecord;
  /** The tab the view is placed on. Absent for views on their own page. */
  readonly tab?: ViewTabRef;
  /** Where the area page shows this view: its tab, the area, or nothing when the area page doesn't exist. */
  readonly route?: Extract<Route, { view: "areas" }>;
}

export interface ViewGroup {
  /** `page`, `area:<name>` or `missing:<name>`: stable and unique. */
  readonly key: string;
  readonly kind: "own-page" | "area" | "missing-area";
  readonly title: string;
  /** The area's name, only when its page exists (the heading links to it). */
  readonly area?: string;
  /** True when the group's views sit on more than the Overview tab, so a tab label tells them apart. */
  readonly showTabs: boolean;
  readonly views: readonly GroupedView[];
}

/** A folder name as words (kept local: vault-links pulls in the router, which needs a browser). */
function humanize(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const OWN_PAGE_TITLE = "Standalone views";
const OVERVIEW_SLUG = "overview";

/** The bare area opens its first tab. Overview needs its own slug when moved elsewhere. */
export function areaTabRoute(area: string, tabs: readonly AreaTab[], tab: AreaTab): Extract<Route, { view: "areas" }> {
  return tab.kind === "overview" && tabs[0] === tab ? { view: "areas", area } : { view: "areas", area, tab: tab.slug };
}

/** Groups every view of the snapshot. `areas` is used exactly as given: its order is the groups' order. */
export function groupViews(snapshot: VaultSnapshot, areas: readonly Area[]): ViewGroup[] {
  const placed = new Set<ViewRecord>();
  const groups: ViewGroup[] = [];

  const own = snapshot.views.filter((v) => typeof v.placement !== "object");
  for (const view of own) placed.add(view);
  if (own.length > 0) {
    groups.push({
      key: "page",
      kind: "own-page",
      title: OWN_PAGE_TITLE,
      showTabs: false,
      views: own.map((view) => ({ view })),
    });
  }

  const known = new Set<string>();
  for (const area of areas) {
    if (known.has(area.name)) continue;
    known.add(area.name);
    const entries: GroupedView[] = [];
    const tabs = areaTabs(snapshot, area.name);
    for (const tab of tabs) {
      for (const view of tab.views) {
        if (placed.has(view)) continue;
        placed.add(view);
        const shown = tab.kind !== "data";
        entries.push({
          view,
          tab: { slug: tab.slug, label: tab.label },
          route: shown ? areaTabRoute(area.name, tabs, tab) : { view: "areas", area: area.name },
        });
      }
    }
    // Views on a tab the area page doesn't build (Data without tables): listed last, linked to the area only.
    for (const view of snapshot.views) {
      if (placed.has(view) || typeof view.placement !== "object" || view.placement.area !== area.name) continue;
      placed.add(view);
      const label = view.placement.tab;
      entries.push({
        view,
        ...(label !== undefined ? { tab: { slug: label, label } } : {}),
        route: { view: "areas", area: area.name },
      });
    }
    if (entries.length > 0) {
      groups.push({
        key: `area:${area.name}`,
        kind: "area",
        title: area.title,
        area: area.name,
        showTabs: entries.some((e) => e.tab !== undefined && e.tab.slug !== OVERVIEW_SLUG),
        views: entries,
      });
    }
  }

  // Views placed on an area with no status note: kept, by area name, with nothing to link to.
  const missing = new Map<string, ViewRecord[]>();
  for (const view of snapshot.views) {
    if (placed.has(view) || typeof view.placement !== "object") continue;
    placed.add(view);
    missing.set(view.placement.area, [...(missing.get(view.placement.area) ?? []), view]);
  }
  for (const [name, views] of [...missing].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const entries = views.map((view): GroupedView => {
      const label = typeof view.placement === "object" ? view.placement.tab : undefined;
      return { view, ...(label !== undefined ? { tab: { slug: label, label } } : {}) };
    });
    groups.push({
      key: `missing:${name}`,
      kind: "missing-area",
      title: humanize(name),
      showTabs: entries.some((e) => e.tab !== undefined),
      views: entries,
    });
  }
  return groups;
}

/** Where one view appears: the area page (on its tab when that tab shows it), or nothing to link to. */
export function viewHome(
  snapshot: VaultSnapshot,
  areas: readonly Area[],
  view: ViewRecord,
): { readonly title: string; readonly route: Extract<Route, { view: "areas" }> } | undefined {
  const entry = groupViews(snapshot, areas)
    .flatMap((g) => g.views.map((e) => ({ group: g, entry: e })))
    .find((e) => e.entry.view.name === view.name);
  if (entry?.group.kind !== "area" || entry.entry.route === undefined) return undefined;
  return { title: entry.group.title, route: entry.entry.route };
}

// ---------------------------------------------------------------------------------------------------------------
// Search, type filter and open groups (the Views page)
// ---------------------------------------------------------------------------------------------------------------

export type ViewKindFilter = "all" | ViewRecord["kind"];

export const VIEW_KIND_FILTERS: readonly { readonly value: ViewKindFilter; readonly label: string }[] = [
  { value: "all", label: "All types" },
  { value: "chart", label: "Charts" },
  { value: "table", label: "Tables" },
  { value: "stat", label: "Numbers" },
  { value: "board", label: "Boards" },
];

/** Singular names used by the search ("chart", "table", "numbers", "board"). */
const KIND_WORDS: Readonly<Record<ViewRecord["kind"], string>> = {
  chart: "chart",
  table: "table",
  stat: "numbers stat",
  board: "board",
};

export interface ViewsFilter {
  readonly query: string;
  readonly kind: ViewKindFilter;
}

export const NO_FILTER: ViewsFilter = { query: "", kind: "all" };

export function isFiltering(filter: ViewsFilter): boolean {
  return filter.query.trim() !== "" || filter.kind !== "all";
}

/** A value that changes whenever the filter does: a group's own toggle during a filter lasts until the next change. */
export function filterKey(filter: ViewsFilter): string {
  return `${filter.kind}:${filter.query.trim().toLowerCase()}`;
}

function matches(entry: GroupedView, group: ViewGroup, filter: ViewsFilter): boolean {
  const { view } = entry;
  if (filter.kind !== "all" && view.kind !== filter.kind) return false;
  const terms = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = [
    view.title,
    view.name,
    view.description ?? "",
    KIND_WORDS[view.kind],
    viewSourceName(view.source),
    entry.tab?.label ?? "",
    group.kind === "own-page" ? "standalone" : group.title,
  ]
    .join("\n")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

/** The groups with only the views that match (every term of the search, and the type), without empty groups. */
export function filterGroups(groups: readonly ViewGroup[], filter: ViewsFilter): ViewGroup[] {
  if (!isFiltering(filter)) return [...groups];
  return groups
    .map((group) => ({ ...group, views: group.views.filter((entry) => matches(entry, group, filter)) }))
    .filter((group) => group.views.length > 0);
}

/**
 * Whether an area group starts open. While a search or type filter is on, every group that still has matches is
 * open. Otherwise the owner's last choice wins, and without one the groups are open only when there are no
 * standalone views (the page would otherwise show nothing but an empty card).
 */
export function groupStartsOpen(o: {
  readonly filtering: boolean;
  readonly remembered: boolean | undefined;
  readonly hasStandalone: boolean;
}): boolean {
  return o.filtering || (o.remembered ?? !o.hasStandalone);
}

/** Which area groups the owner opened or closed, per Brain, for the length of the session (memory only). */
export interface GroupMemory {
  read(brain: string, key: string): boolean | undefined;
  write(brain: string, key: string, open: boolean): void;
}

export function createGroupMemory(): GroupMemory {
  const byBrain = new Map<string, Map<string, boolean>>();
  return {
    read: (brain, key) => byBrain.get(brain)?.get(key),
    write: (brain, key, open) => {
      const groups = byBrain.get(brain) ?? new Map<string, boolean>();
      groups.set(key, open);
      byBrain.set(brain, groups);
    },
  };
}

export const sessionGroupMemory: GroupMemory = createGroupMemory();
