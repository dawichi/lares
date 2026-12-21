/**
 * The sidebar as data (spec/sidebar.md): General, Workspace and Brain, built from the manifest's `dashboard.sidebar`
 * (core `readSidebar`), the legacy `dashboard.navigation`, the areas and a local hidden-pages choice. Pure (no
 * React), so it is unit-tested (test/sidebar-model.test.ts). Whatever cannot be shown (an area that is gone, a route
 * that does not exist, Budget without its module) is skipped, never an error: the default sidebar is the fallback.
 */
import {
  areaTabs,
  readSidebar,
  SIDEBAR_BRAIN,
  SIDEBAR_GENERAL,
  SIDEBAR_PAGES,
  type SidebarConfig,
  type SidebarEntry,
  type SidebarLeaf,
  type SidebarPage,
  sidebarGroupPages,
  sidebarRouteStatus,
  type VaultSnapshot,
} from "@lares/core";
import { href, type Route } from "../router.ts";
import { type AreaIconName, type AreaTone, areaIconName } from "./area-icon.ts";
import { destination } from "./identity.ts";
import { humanize } from "./vault-links.ts";
import type { Area } from "./vault-model.ts";
import { areaTabRoute } from "./view-groups.ts";

/** A built-in icon of a page: the page keys, and Settings (never hidden, so not a page key). */
export type IconPage = SidebarPage | "settings";

export type NodeIcon =
  /** The page's own icon. */
  | { readonly kind: "page"; readonly page: IconPage }
  /** An area icon from the closed set, tinted when the colour is known. Without a name nothing is drawn. */
  | { readonly kind: "named"; readonly name?: AreaIconName; readonly color?: AreaTone };

export interface SidebarNode {
  /** Unique in the sidebar (for React keys and tests). */
  readonly key: string;
  readonly label: string;
  /** Where the label goes. A group has none: its label only opens and closes it. */
  readonly to?: Route;
  readonly icon: NodeIcon;
  /** Exactly one node of the whole sidebar is active (it carries `aria-current`). */
  readonly active: boolean;
  /** True on the parent of the active node: it opens by itself. */
  readonly holdsActive: boolean;
  /** Starts open (`expand: true`). */
  readonly expand: boolean;
  readonly children: readonly SidebarNode[];
  /** The Areas list keeps its `data-section="Areas"` hook. */
  readonly section?: string;
  /** A workspace group (v0.5.1): its label also opens the children, whether or not it has a page to go to. */
  readonly group?: true;
  readonly badge?: { readonly count: number; readonly error: boolean; readonly label: string };
}

export interface SidebarModel {
  readonly general: readonly SidebarNode[];
  readonly workspace: readonly SidebarNode[];
  readonly brain: readonly SidebarNode[];
  /** The General section shows the legacy `dashboard.navigation` list (there is no Workspace). */
  readonly legacy: boolean;
}

export interface SidebarInput {
  readonly snapshot: VaultSnapshot | null;
  /** In the dashboard's order (`area_order`). */
  readonly areas: readonly Area[];
  readonly route: Route;
  /** finance-ledger installed: Budget exists. */
  readonly ledger: boolean;
  /** The local choice of hidden pages: when set it replaces the manifest's `hide`. */
  readonly hiddenPages: readonly string[] | undefined;
  /** The legacy `dashboard.navigation` links (core of `identity()`), used when `general`/`workspace` are not set. */
  readonly links: readonly { readonly label: string; readonly to: Route }[];
  readonly issues: { readonly errors: number; readonly warnings: number };
  /** The page's own name for a route pinned without a label. */
  readonly labelOf: (route: Route) => string;
}

export const PAGE_LABELS: Readonly<Record<SidebarPage, string>> = {
  daily: "Daily",
  agenda: "Agenda",
  views: "Views",
  areas: "Areas",
  budget: "Budget",
  knowledge: "Knowledge",
  data: "Raw data",
  issues: "Data issues",
  changes: "Changes",
};

const PAGE_SET: ReadonlySet<string> = new Set(SIDEBAR_PAGES);

/** The page a route is the root of (`#/budget`, `#/agenda`, ...), else undefined: a sub-page is not hidden by it. */
export function rootPage(route: Route): SidebarPage | undefined {
  const target = href(route);
  return SIDEBAR_PAGES.find((page) => href({ view: page } as Route) === target);
}

/** The pages hidden on this computer: the local choice replaces the manifest's list (unknown keys are ignored). */
export function hiddenSet(config: SidebarConfig, hiddenPages: readonly string[] | undefined): ReadonlySet<SidebarPage> {
  const source = hiddenPages !== undefined ? hiddenPages : config.hide;
  return new Set(source.filter((page): page is SidebarPage => PAGE_SET.has(page)));
}

export interface Draft {
  readonly key: string;
  readonly label: string;
  readonly to?: Route;
  readonly icon: NodeIcon;
  readonly expand: boolean;
  readonly children: readonly Draft[];
  readonly section?: string;
  readonly group?: true;
  readonly badge?: SidebarNode["badge"];
}

function areaPage(route: Route): string | undefined {
  return route.view === "areas" ? route.area : undefined;
}

/** The owner area of a route: its area page, a tab, or a note under `areas/<name>/`. */
function ownerArea(route: Route): string | undefined {
  if (route.view === "areas") return route.area;
  return route.view === "note" ? /^areas\/([^/]+)\//.exec(route.path)?.[1] : undefined;
}

/** `areas/x/overview` is the area's own address when Overview is its first tab. */
function canonical(route: Route, snapshot: VaultSnapshot | null): Route {
  if (snapshot === null || route.view !== "areas" || route.area === undefined || route.tab === undefined) return route;
  const tabs = areaTabs(snapshot, route.area);
  const tab = tabs.find((t) => t.slug === route.tab);
  return tab === undefined ? route : areaTabRoute(route.area, tabs, tab);
}

/** The pages that can hold the current one when no node links to it exactly, most specific first. */
function owners(route: Route): Route[] {
  const area = ownerArea(route);
  switch (route.view) {
    case "areas":
    case "note":
      return [...(area !== undefined ? [{ view: "areas", area } as Route] : []), { view: "areas" }];
    case "agenda":
      return [{ view: "agenda" }];
    case "views":
      return [{ view: "views" }];
    case "data":
      return [{ view: "data" }];
    case "changes":
      return [{ view: "changes" }];
    default:
      return [];
  }
}

function flatten(drafts: readonly Draft[]): Draft[] {
  return drafts.flatMap((draft) => [draft, ...flatten(draft.children)]);
}

/**
 * The single node that is current: the first (top to bottom, a parent before its children) that links to exactly
 * this route; else the first that links to the page that holds it. Two nodes may link to one route (a pin and the
 * Areas list): only the first is ever highlighted.
 */
export function activeKey(sections: readonly (readonly Draft[])[], route: Route): string | undefined {
  const flat = flatten(sections.flat()).filter((d) => d.to !== undefined);
  const find = (target: Route) => flat.find((d) => d.to !== undefined && href(d.to) === href(target))?.key;
  return (
    find(route) ??
    owners(route)
      .map(find)
      .find((key) => key !== undefined)
  );
}

function finish(sections: readonly (readonly Draft[])[], key: string | undefined): SidebarNode[][] {
  const nodes = (drafts: readonly Draft[]): { list: SidebarNode[]; has: boolean } => {
    let has = false;
    const list = drafts.map((draft): SidebarNode => {
      const inner = nodes(draft.children);
      const active = draft.key === key;
      if (active || inner.has) has = true;
      return {
        key: draft.key,
        label: draft.label,
        ...(draft.to !== undefined ? { to: draft.to } : {}),
        icon: draft.icon,
        active,
        holdsActive: inner.has,
        expand: draft.expand,
        children: inner.list,
        ...(draft.section !== undefined ? { section: draft.section } : {}),
        ...(draft.group === true ? { group: true as const } : {}),
        ...(draft.badge !== undefined ? { badge: draft.badge } : {}),
      };
    });
    return { list, has };
  };
  return sections.map((section) => nodes(section).list);
}

const page = (key: SidebarPage, extra: Partial<Draft> = {}): Draft => ({
  key: `page:${key}`,
  label: PAGE_LABELS[key],
  to: { view: key } as Route,
  icon: { kind: "page", page: key },
  expand: false,
  children: [],
  ...extra,
});

function issuesBadge(issues: SidebarInput["issues"]): SidebarNode["badge"] | undefined {
  const { errors, warnings } = issues;
  if (errors + warnings === 0) return undefined;
  return errors > 0
    ? { count: errors, error: true, label: `${errors} ${errors === 1 ? "error" : "errors"}` }
    : { count: warnings, error: false, label: `${warnings} ${warnings === 1 ? "warning" : "warnings"}` };
}

function namedIcon(name: string | undefined, area?: Area): NodeIcon {
  const icon = areaIconName(name) ?? area?.icon;
  return {
    kind: "named",
    ...(icon !== undefined ? { name: icon } : {}),
    ...(area?.color ? { color: area.color } : {}),
  };
}

/** An area's own icon and colour (or the override), the page's built-in icon for any other route. */
function leafIcon(route: Route, area: Area | undefined, override: string | undefined, top: boolean): NodeIcon {
  if (area !== undefined) {
    // A top-level area without an icon of its own keeps the Areas icon, so the row is not left bare.
    return top && override === undefined && area.icon === undefined
      ? { kind: "page", page: "areas" }
      : namedIcon(override, area);
  }
  if (override !== undefined) return namedIcon(override);
  return {
    kind: "page",
    page: route.view === "settings" ? "settings" : (rootPage({ view: route.view } as Route) ?? "areas"),
  };
}

type LeafContext = Pick<SidebarInput, "snapshot" | "ledger" | "labelOf"> & {
  readonly byName: ReadonlyMap<string, Area>;
};

/** What a pin opens and how it reads: its route, the area it belongs to, and the label and icon it inherits. */
interface ResolvedLeaf {
  readonly route: Route;
  readonly area: Area | undefined;
  readonly label: string;
  readonly icon: NodeIcon;
}

/** A pin as the place it opens, or null when that place cannot be shown (gone, not installed). */
function resolveLeaf(context: LeafContext, item: SidebarLeaf, top: boolean): ResolvedLeaf | null {
  const { snapshot, byName } = context;
  let route: Route | null;
  let area: Area | undefined;
  if (item.kind === "area") {
    area = byName.get(item.area);
    route = area === undefined ? null : { view: "areas", area: area.name };
  } else {
    route =
      snapshot !== null && sidebarRouteStatus(snapshot, item.route) === "ok"
        ? destination(item.route, context.ledger)
        : null;
    if (route !== null) route = canonical(route, snapshot);
    const name = route === null ? undefined : areaPage(route);
    area = name === undefined ? undefined : byName.get(name);
  }
  if (route === null) return null;
  const label = item.label ?? (item.kind === "area" ? (area?.title ?? "") : context.labelOf(route));
  return { route, area, label, icon: leafIcon(route, area, item.icon, top) };
}

/** What a group page card is: an area, one of its tabs, a view or any other page. */
export type GroupMemberKind = "area" | "tab" | "view" | "page";

/** One place of a group, as the group's page shows it: with the label, icon and colour its pin inherits. */
export interface GroupMember {
  readonly key: string;
  readonly kind: GroupMemberKind;
  readonly label: string;
  readonly to: Route;
  readonly icon: NodeIcon;
  /** Where it comes from, in words: "Area", "Tab of Car", "View in Car", "Page". */
  readonly origin: string;
  /** The area behind an area card or a tab (its summary and views fill the card). */
  readonly area?: Area;
}

/** A workspace group's page (v0.5.1), derived from `dashboard.sidebar.workspace` with no setting of its own. */
export interface GroupPage {
  readonly at: string;
  readonly slug: string;
  readonly label: string;
  /** The group's icon (`folder` unless it sets one), the same as its sidebar item. */
  readonly icon: AreaIconName;
  /** False when an earlier group has the same address: it only opens and closes in the sidebar. */
  readonly owner: boolean;
  readonly members: readonly GroupMember[];
}

function memberOf(context: LeafContext, resolved: ResolvedLeaf): GroupMember {
  const { route, area } = resolved;
  const base = { key: `member:${href(route)}`, label: resolved.label, to: route, icon: resolved.icon };
  if (route.view === "areas" && route.area !== undefined) {
    const owner = area?.title ?? humanize(route.area);
    return route.tab === undefined
      ? { ...base, kind: "area", origin: "Area", ...(area !== undefined ? { area } : {}) }
      : { ...base, kind: "tab", origin: `Tab of ${owner}`, ...(area !== undefined ? { area } : {}) };
  }
  if (route.view === "views" && route.name !== undefined) {
    const placement = context.snapshot?.views.find((v) => v.name === route.name)?.placement;
    const inArea = typeof placement === "object" ? context.byName.get(placement.area) : undefined;
    return { ...base, kind: "view", origin: inArea === undefined ? "View" : `View in ${inArea.title}` };
  }
  return { ...base, kind: "page", origin: "Page" };
}

/**
 * The page of every workspace group that shows something: the same members, in the same order, with the same labels,
 * icons and colours as the group has in the sidebar (core `sidebarGroupPages` decides which places count). Nothing
 * is configured for it: the address comes from the group's label. Hidden sidebar pages do not matter here, since
 * hiding is only cosmetic.
 */
export function groupPages(input: Pick<SidebarInput, "snapshot" | "areas" | "ledger" | "labelOf">): GroupPage[] {
  const { snapshot } = input;
  if (snapshot === null) return [];
  const context: LeafContext = {
    snapshot,
    ledger: input.ledger,
    labelOf: input.labelOf,
    byName: new Map(input.areas.map((a) => [a.name, a])),
  };
  return sidebarGroupPages(snapshot).flatMap((page): GroupPage[] => {
    const members = page.members.flatMap((item) => {
      const resolved = resolveLeaf(context, item, false);
      return resolved === null ? [] : [memberOf(context, resolved)];
    });
    if (members.length === 0) return [];
    return [
      {
        at: page.at,
        slug: page.slug,
        label: page.label,
        icon: areaIconName(page.icon ?? "folder") ?? "folder",
        owner: page.owner,
        members,
      },
    ];
  });
}

export function buildSidebar(input: SidebarInput): SidebarModel {
  const { snapshot } = input;
  const config = readSidebar(snapshot?.manifest ?? null);
  const hidden = hiddenSet(config, input.hiddenPages);
  const byName = new Map(input.areas.map((a) => [a.name, a]));
  const context: LeafContext = { snapshot, ledger: input.ledger, labelOf: input.labelOf, byName };
  const placed = new Set<string>();
  const visible = (route: Route) => {
    const root = rootPage(route);
    return root === undefined || !hidden.has(root);
  };

  /** A pin as a node, or null when it cannot be shown (gone, hidden, not installed or already placed). */
  const leaf = (item: SidebarLeaf, top: boolean): Draft | null => {
    const resolved = resolveLeaf(context, item, top);
    if (resolved === null) return null;
    const { route, area, label, icon } = resolved;
    if (!visible(route) || placed.has(href(route))) return null;
    placed.add(href(route));
    let children: Draft[] = [];
    if (top && item.kind === "area" && item.expand && snapshot !== null && area !== undefined) {
      const tabs = areaTabs(snapshot, area.name);
      children = tabs.flatMap((tab): Draft[] => {
        const to = areaTabRoute(area.name, tabs, tab);
        return href(to) === href(route)
          ? []
          : [
              {
                key: `tab:${area.name}:${tab.slug}`,
                label: tab.label,
                to,
                icon: { kind: "named" },
                expand: false,
                children: [],
              },
            ];
      });
    }
    return {
      key: `pin:${href(route)}`,
      label,
      to: route,
      icon,
      expand: top && item.kind === "area" && item.expand && children.length > 0,
      children,
    };
  };

  // A group has the places its page lists (core decides which count); hiding a page only leaves its row out.
  const pages = new Map(groupPages(input).map((page) => [page.at, page]));
  const group = (entry: Extract<SidebarEntry, { kind: "group" }>): Draft | null => {
    const page = pages.get(entry.at);
    if (page === undefined) return null;
    const children = page.members.flatMap((member): Draft[] => {
      if (!visible(member.to) || placed.has(href(member.to))) return [];
      placed.add(href(member.to));
      return [
        {
          key: `pin:${href(member.to)}`,
          label: member.label,
          to: member.to,
          icon: member.icon,
          expand: false,
          children: [],
        },
      ];
    });
    if (children.length === 0) return null;
    return {
      key: `group:${entry.at}`,
      label: entry.label,
      // The label opens the group's page; a group that shares its address with an earlier one only opens and closes.
      ...(page.owner ? { to: { view: "groups", slug: page.slug } as Route } : {}),
      icon: namedIcon(entry.icon ?? "folder"),
      expand: entry.expand,
      group: true as const,
      children,
    };
  };

  // General: the listed pages first, the others after them in the default order.
  const general: Draft[] = [...config.general, ...SIDEBAR_GENERAL.filter((k) => !config.general.includes(k))]
    .filter((key) => !hidden.has(key))
    .map((key) => page(key));

  // Brain: always at the bottom, never reordered.
  const badge = issuesBadge(input.issues);
  const brain: Draft[] = SIDEBAR_BRAIN.filter((key) => !hidden.has(key)).map((key) =>
    key === "issues" && badge !== undefined ? page(key, { badge }) : page(key),
  );

  if (!config.custom && input.links.length > 0) {
    const links = input.links.flatMap((link, index): Draft[] => {
      const route = canonical(link.to, snapshot);
      if (!visible(route) || placed.has(href(route))) return [];
      placed.add(href(route));
      const name = areaPage(route);
      const area = name === undefined ? undefined : byName.get(name);
      return [
        {
          key: `link:${index}`,
          label: link.label,
          to: route,
          icon: leafIcon(route, area, undefined, true),
          expand: false,
          children: [],
        },
      ];
    });
    return assemble([links, [], brain], input, true);
  }

  // Workspace: the entries in order, then whatever was not placed: the Areas list and Budget.
  const workspace: Draft[] = [];
  let remainingAt: number | null = null;
  for (const entry of config.workspace ?? []) {
    if (entry.kind === "remaining") {
      remainingAt ??= workspace.length;
    } else if (entry.kind === "group") {
      const node = group(entry);
      if (node !== null) workspace.push(node);
    } else if (entry.kind === "route" && entry.route === "areas") {
      // The Areas page is the Areas list: pinning it places the list there.
      remainingAt ??= workspace.length;
    } else {
      const node = leaf(entry, true);
      if (node !== null) workspace.push(node);
    }
  }
  if (!hidden.has("areas")) {
    const rest = input.areas.filter((a) => !placed.has(href({ view: "areas", area: a.name })));
    const list: Draft = {
      ...page("areas"),
      section: "Areas",
      children: rest.map((a) => ({
        key: `area:${a.name}`,
        label: a.title,
        to: { view: "areas", area: a.name } as Route,
        icon: namedIcon(undefined, a),
        expand: false,
        children: [],
      })),
    };
    workspace.splice(remainingAt ?? workspace.length, 0, list);
  }
  if (input.ledger && !hidden.has("budget") && !placed.has(href({ view: "budget" }))) workspace.push(page("budget"));
  return assemble([general, workspace, brain], input, false);
}

function assemble(sections: readonly (readonly Draft[])[], input: SidebarInput, legacy: boolean): SidebarModel {
  const route = canonical(input.route, input.snapshot);
  const [general = [], workspace = [], brain = []] = finish(sections, activeKey(sections, route));
  return { general, workspace, brain, legacy };
}
