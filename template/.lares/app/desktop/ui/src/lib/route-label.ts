/** The human name of a page, for "Back to <name>": the title the reader saw there, not its address. */
import {
  areaTabs,
  parseMarkdown,
  readSidebar,
  type SidebarConfig,
  type SidebarLeaf,
  sidebarGroupPages,
  sidebarPlace,
  sidebarRouteStatus,
  type VaultPath,
  type VaultSnapshot,
} from "@lares/core";
import { href, type Route } from "../router.ts";
import { destination } from "./identity.ts";
import { humanize, leadingTitle } from "./vault-links.ts";
import { areas } from "./vault-model.ts";
import { areaTabRoute } from "./view-groups.ts";

export interface LabelContext {
  readonly snapshot: VaultSnapshot | null;
  readonly files: ReadonlyMap<VaultPath, string>;
  /**
   * The legacy navigation names (`dashboard.navigation`): the reader's words win. They apply only while the manifest
   * sets neither `dashboard.sidebar.general` nor `dashboard.sidebar.workspace`; otherwise the sidebar's own labels do.
   */
  readonly links: readonly { readonly label: string; readonly to: Route }[];
}

const MAX = 60;
const MODES = { list: "List", board: "Board", calendar: "Calendar" } as const;

export function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX ? `${flat.slice(0, MAX - 1).trimEnd()}…` : flat;
}

/** A name the owner gave a place, and the group that holds it in the sidebar (both help to find it). */
export interface NavigationName {
  readonly to: Route;
  /** Absent when the place only sits in a named group. */
  readonly label?: string;
  readonly group?: string;
}

/** `areas/x/overview` is the area's own address when Overview is its first tab (the same rule as the sidebar). */
export function canonicalRoute(route: Route, snapshot: VaultSnapshot | null): Route {
  if (snapshot === null || route.view !== "areas" || route.area === undefined || route.tab === undefined) return route;
  const tabs = areaTabs(snapshot, route.area);
  const tab = tabs.find((t) => t.slug === route.tab);
  return tab === undefined ? route : areaTabRoute(route.area, tabs, tab);
}

const sidebarNamesCache = new WeakMap<VaultSnapshot, readonly NavigationName[]>();

/** The names of the pins and group items of `dashboard.sidebar.workspace`, by the place each one opens. */
function sidebarNames(snapshot: VaultSnapshot, config: SidebarConfig): readonly NavigationName[] {
  const cached = sidebarNamesCache.get(snapshot);
  if (cached !== undefined) return cached;
  const names: NavigationName[] = [];
  const placed = new Set<string>();
  const take = (leaf: SidebarLeaf, group?: string) => {
    const place = sidebarPlace(leaf);
    // The Areas page is the Areas list (its pin only says where the list goes): it takes no name.
    if (place === "areas" || sidebarRouteStatus(snapshot, place) !== "ok") return;
    const route = destination(place, true);
    if (route === null) return;
    const to = canonicalRoute(route, snapshot);
    // As in the sidebar, a place keeps its first pin: a later one is never shown, so its name is not used.
    if (placed.has(href(to))) return;
    placed.add(href(to));
    if (leaf.label === undefined && group === undefined) return;
    names.push({
      to,
      ...(leaf.label !== undefined ? { label: leaf.label } : {}),
      ...(group !== undefined ? { group } : {}),
    });
  };
  for (const entry of config.workspace ?? []) {
    if (entry.kind === "group") for (const item of entry.items) take(item, entry.label);
    else if (entry.kind !== "remaining") take(entry);
  }
  sidebarNamesCache.set(snapshot, names);
  return names;
}

/**
 * The names the owner gave places. When the manifest sets `dashboard.sidebar.general` or `workspace` the sidebar
 * replaces the legacy `dashboard.navigation` list, so only its labels count and the legacy ones are stale; otherwise
 * the legacy `links` are the names. Hidden pages keep their names: hiding is the sidebar's, not the search's.
 */
export function navigationNames(
  snapshot: VaultSnapshot | null,
  links: readonly { readonly label: string; readonly to: Route }[],
): readonly NavigationName[] {
  if (snapshot !== null) {
    const config = readSidebar(snapshot.manifest);
    if (config.custom) return sidebarNames(snapshot, config);
  }
  return links.map((link) => ({ to: canonicalRoute(link.to, snapshot), label: link.label }));
}

export function routeLabel(route: Route, context: LabelContext): string {
  const names = navigationNames(context.snapshot, context.links);
  const target = href(canonicalRoute(route, context.snapshot));
  const custom = names.find((name) => name.label !== undefined && href(name.to) === target);
  if (custom?.label !== undefined) return clip(custom.label);
  return clip(describe(route, context));
}

function describe(route: Route, { snapshot, files }: LabelContext): string {
  switch (route.view) {
    case "daily":
      return "Daily";
    case "knowledge":
      return "Knowledge";
    case "agenda":
      return route.mode === undefined ? "Agenda" : `Agenda · ${MODES[route.mode]}`;
    case "areas": {
      if (route.area === undefined) return "Areas";
      const area = snapshot === null ? undefined : areas(snapshot, files).find((a) => a.name === route.area);
      if (snapshot === null || area === undefined) return humanize(route.area);
      // The area's own tab, as its tab strip shows it (only when the area has tabs to tell apart).
      const tabs = areaTabs(snapshot, area.name);
      const tab = tabs.find((t) => t.slug === route.tab) ?? tabs[0];
      return tabs.length > 1 && tab !== undefined ? `${area.title} · ${tab.label}` : area.title;
    }
    case "groups": {
      // The group's own label, as its page and sidebar item show it; an address with no group is only a name.
      const page =
        snapshot === null ? undefined : sidebarGroupPages(snapshot).find((g) => g.owner && g.slug === route.slug);
      return page?.label ?? humanize(route.slug);
    }
    case "note": {
      const text = files.get(route.path as VaultPath);
      const fallback = humanize(route.path.split("/").at(-1) ?? route.path);
      if (text === undefined) return fallback;
      const parsed = parseMarkdown(route.path as VaultPath, text);
      // Unreadable frontmatter may mark the note private: its heading is not used as a label.
      return parsed.issues.length > 0 ? fallback : (leadingTitle(parsed.body) ?? fallback);
    }
    case "data":
      return route.name ?? "Raw data";
    case "views": {
      if (route.name === undefined) return "Views";
      return snapshot?.views.find((v) => v.name === route.name)?.title ?? route.name;
    }
    case "issues":
      return "Data issues";
    case "budget":
      return "Budget";
    case "changes":
      return route.commit === undefined ? "Changes" : `Commit ${route.commit.slice(0, 7)}`;
    case "settings":
      return "Settings";
  }
}
