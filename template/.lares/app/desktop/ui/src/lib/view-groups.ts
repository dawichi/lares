/**
 * How the Views page groups its cards (spec/ui.md, Views): the views on their own page first, then one group per
 * area that has views, in the order the areas are given, each group listing its views tab by tab in the order the
 * area's own tab strip shows them. Every view lands in exactly one group, once: a view placed on an area the vault
 * doesn't have (or on a tab the area page doesn't show) is still listed, just without a link to a page that would
 * not show it. Pure: no manifest, no DOM.
 */
import { type AreaTab, areaTabs, type VaultSnapshot, type ViewRecord } from "@lares/core";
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

const OWN_PAGE_TITLE = "Own page";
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
