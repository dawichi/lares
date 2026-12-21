/**
 * What the global search offers: the places in the Brain (pages, areas and their tabs, views), found by name, and the
 * Knowledge results behind them. Destinations come first, then notes and records from core's context index (the
 * same privacy-filtered entries as the Knowledge page and `lares search`: no raw sources, no private notes). Pure
 * (test/dashboard-search.test.ts).
 */
import {
  areaTabs,
  type ContextEntry,
  contextEntries,
  sidebarGroupPages,
  type VaultPath,
  type VaultSnapshot,
  visiblePath,
  withheld,
} from "@lares/core";
import { href, type Route } from "../router.ts";
import { fold, type Hit, searchHits, searchTerms } from "./knowledge-model.ts";
import { navigationNames } from "./route-label.ts";
import { areas } from "./vault-model.ts";
import { areaTabRoute } from "./view-groups.ts";

export type DestinationKind = "page" | "group" | "area" | "tab" | "view";

export interface Destination {
  readonly key: string;
  readonly kind: DestinationKind;
  readonly label: string;
  /** What it is, shown beside the name: "Page", "Group", "Area", "Costs tab of Home", "View". */
  readonly detail: string;
  readonly to: Route;
  /** More words that find it without showing: synonyms, the standard name when the Brain renamed the page. */
  readonly words: string;
  /** The area's own icon and colour, as its `status.md` declares them, or a group's icon (decorative). */
  readonly area?: { readonly icon?: unknown; readonly color?: unknown };
}

export interface NavigationLink {
  readonly label: string;
  readonly to: Route;
}

const PAGES: readonly { readonly to: Route; readonly label: string; readonly words: string }[] = [
  { to: { view: "daily" }, label: "Daily", words: "today day journal" },
  { to: { view: "knowledge" }, label: "Knowledge", words: "notes records browse" },
  { to: { view: "agenda" }, label: "Agenda", words: "calendar tasks schedule" },
  { to: { view: "agenda", mode: "list" }, label: "Agenda · List", words: "tasks schedule" },
  { to: { view: "agenda", mode: "board" }, label: "Agenda · Board", words: "tasks kanban columns" },
  { to: { view: "agenda", mode: "calendar" }, label: "Agenda · Calendar", words: "month schedule dates" },
  { to: { view: "areas" }, label: "Areas", words: "folders topics" },
  { to: { view: "views" }, label: "Views", words: "charts tables dashboards" },
  { to: { view: "budget" }, label: "Budget", words: "money finance ledger spending" },
  { to: { view: "data" }, label: "Raw data", words: "tables registries datasets" },
  { to: { view: "issues" }, label: "Data issues", words: "errors warnings problems validation" },
  { to: { view: "changes" }, label: "Changes", words: "history commits log" },
  { to: { view: "settings" }, label: "Settings", words: "preferences theme appearance density" },
];

/**
 * Every place the global search can open. The Brain's own names replace the standard ones, and the standard ones still
 * find them: the labels of `dashboard.sidebar.workspace` (pins and group items) when the manifest sets the General
 * or Workspace section, else the legacy `dashboard.navigation` (`links`), never both. A group's name finds the places
 * inside it. A tab takes the name its area has. Hidden pages are listed too. Budget is listed only with
 * finance-ledger, like the sidebar.
 */
export function destinations(
  snapshot: VaultSnapshot,
  files: ReadonlyMap<VaultPath, string>,
  links: readonly NavigationLink[],
  ledger: boolean,
): Destination[] {
  const custom = new Map(navigationNames(snapshot, links).map((name) => [href(name.to), name]));
  const named = (to: Route, label: string, words: string) => {
    const own = custom.get(href(to));
    const found = own?.group === undefined ? words : `${words} ${own.group}`;
    return own?.label === undefined || own.label === label
      ? { label, words: found }
      : { label: own.label, words: `${label} ${found}` };
  };
  const list: Destination[] = [];
  // One destination per address: a tab that is the area's own address, or a repeat, is not listed twice.
  const seen = new Set<string>();
  const add = (item: Destination) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    list.push(item);
  };
  for (const page of PAGES) {
    if (page.to.view === "budget" && !ledger) continue;
    const { label, words } = named(page.to, page.label, page.words);
    add({ key: href(page.to), kind: "page", label, detail: "Page", to: page.to, words });
  }
  // A workspace group has a page of its own (v0.5.1): its name finds it, as the sidebar and the page show it.
  for (const group of sidebarGroupPages(snapshot)) {
    if (!group.owner) continue;
    const to: Route = { view: "groups", slug: group.slug };
    add({
      key: href(to),
      kind: "group",
      label: group.label,
      detail: "Group",
      to,
      words: "group workspace sidebar",
      area: { icon: group.icon ?? "folder" },
    });
  }
  for (const area of areas(snapshot, files)) {
    const to: Route = { view: "areas", area: area.name };
    const visual = { icon: area.icon, color: area.color };
    const summary =
      visiblePath(area.note.path) && !withheld(Object.entries(area.note.frontmatter)) ? area.summary : undefined;
    const own = named(to, area.title, `${area.name} ${summary ?? ""}`);
    add({ key: href(to), kind: "area", label: own.label, detail: "Area", to, words: own.words, area: visual });
    const tabs = areaTabs(snapshot, area.name);
    // Every tab has its address, as the tab strip links it. Only Overview as the first tab is the area itself.
    if (tabs.length > 1) {
      for (const tab of tabs) {
        const tabTo = areaTabRoute(area.name, tabs, tab);
        const name = named(tabTo, `${own.label} · ${tab.label}`, `${tab.label} ${area.name} ${area.title}`);
        add({
          key: href(tabTo),
          kind: "tab",
          label: name.label,
          detail: `${tab.label} tab`,
          to: tabTo,
          words: name.words,
          area: visual,
        });
      }
    }
  }
  for (const view of snapshot.views) {
    const to: Route = { view: "views", name: view.name };
    const inArea = typeof view.placement === "object" ? view.placement.area : undefined;
    const title = view.title === "" ? view.name : view.title;
    const own = named(to, title, `${view.name} ${view.kind} ${view.description ?? ""} ${inArea ?? ""}`);
    add({ key: href(to), kind: "view", label: own.label, detail: "View", to, words: own.words });
  }
  return list;
}

/**
 * The standard order of results: groups first (a group's name is the most specific thing a query can name, and the
 * places inside it find it only through its words), then pages, then areas and their tabs, then views.
 */
const ORDER: Record<DestinationKind, number> = { group: 0, page: 1, area: 2, tab: 2, view: 3 };

/** A name that starts with the query reads best; a word that starts with it next; then any other mention. */
function score(item: Destination, terms: readonly string[]): number | null {
  const label = fold(item.label);
  const rest = fold(`${item.detail} ${item.words}`);
  let worst = 0;
  for (const term of terms) {
    let at: number;
    if (label.startsWith(term)) at = 0;
    else if (label.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(term))) at = 1;
    else if (label.includes(term)) at = 2;
    else if (rest.includes(term)) at = 3;
    else return null;
    worst = Math.max(worst, at);
  }
  return worst;
}

/** The destinations whose name or words contain every word of the query, best first, each kind capped. */
export function matchDestinations(
  list: readonly Destination[],
  query: string,
  caps: { readonly page: number; readonly area: number; readonly view: number } = { page: 5, area: 6, view: 5 },
): Destination[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const scored = list.flatMap((item, order) => {
    const value = score(item, terms);
    return value === null ? [] : [{ item, value, order }];
  });
  scored.sort((a, b) => ORDER[a.item.kind] - ORDER[b.item.kind] || a.value - b.value || a.order - b.order);
  const taken = { page: 0, area: 0, view: 0 };
  const result: Destination[] = [];
  for (const { item } of scored) {
    const group = item.kind === "tab" || item.kind === "group" ? "area" : item.kind;
    if (taken[group] >= caps[group]) continue;
    taken[group]++;
    result.push(item);
  }
  return result;
}

/** What the box offers before anything is typed: every page, group and area, not each tab and view. */
export function suggestedDestinations(list: readonly Destination[]): Destination[] {
  return list.filter((item) => item.kind === "page" || item.kind === "group" || item.kind === "area");
}

/** Notes and records matching the query, as many as `limit`, and how many there are in all. */
export interface KnowledgeResults {
  readonly shown: readonly Hit[];
  readonly total: number;
}

const entryCache = new WeakMap<ReadonlyMap<VaultPath, string>, { snapshot: VaultSnapshot; entries: ContextEntry[] }>();

/** Core's context index for this read of the Brain; built once for as long as the files are the same. */
export function knowledgeEntries(snapshot: VaultSnapshot, files: ReadonlyMap<VaultPath, string>): ContextEntry[] {
  const cached = entryCache.get(files);
  if (cached !== undefined && cached.snapshot === snapshot) return cached.entries;
  const entries = contextEntries(snapshot, files);
  entryCache.set(files, { snapshot, entries });
  return entries;
}

export function knowledgeResults(entries: readonly ContextEntry[], query: string, limit: number): KnowledgeResults {
  const hits = searchHits(entries, query);
  return { shown: hits.slice(0, limit), total: hits.length };
}
