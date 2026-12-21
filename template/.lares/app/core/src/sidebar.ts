/**
 * The dashboard's sidebar (`dashboard.sidebar` in the manifest, v0.5.0, spec/sidebar.md): which pages are hidden,
 * the order of the General section and what the Workspace section pins, groups and expands. This file reads the
 * section leniently (the manifest schema is the strict gate, so a value that gets here is already well formed, but
 * a caller may pass anything), and reports routes, areas and tabs that do not exist as doctor warnings. The
 * dashboard only reads it. Pure.
 */
import { AREA_ICONS } from "./area-identity.ts";
import { areaTabs } from "./area-tabs.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { VaultSnapshot } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";

/** Every page the sidebar can hide, in the order of the default sidebar (General, Workspace, Brain). */
export const SIDEBAR_PAGES = [
  "daily",
  "agenda",
  "views",
  "areas",
  "budget",
  "knowledge",
  "data",
  "issues",
  "changes",
] as const;
export type SidebarPage = (typeof SIDEBAR_PAGES)[number];

/** The General section: its default order. */
export const SIDEBAR_GENERAL = ["daily", "agenda", "views"] as const;
export type SidebarGeneralPage = (typeof SIDEBAR_GENERAL)[number];

/** The Brain section: its default order. */
export const SIDEBAR_BRAIN = ["knowledge", "data", "issues", "changes"] as const;

/** The same pattern as `dashboard.navigation[].route` in manifest.schema.json: a local route, no hash. */
export const SIDEBAR_ROUTE =
  /^(daily|knowledge|agenda(\/(list|board|calendar))?|budget|areas(\/[a-z0-9_-]+){0,2}|views(\/[a-z0-9_-]+)?|changes|data|issues|settings)$/;

/** The most entries of Workspace and the most items of one group (the schema's limits). */
export const SIDEBAR_MAX_WORKSPACE = 48;
export const SIDEBAR_MAX_GROUP = 24;

const MANIFEST_FILE = ".lares/manifest.yaml" as VaultPath;
const PAGE_SET: ReadonlySet<string> = new Set(SIDEBAR_PAGES);
const GENERAL_SET: ReadonlySet<string> = new Set(SIDEBAR_GENERAL);
const ICON_SET: ReadonlySet<string> = new Set(AREA_ICONS);
const AREA_NAME = /^[^/\\:]+$/;

/** A pin: an area or a route. `at` is its place in the manifest (`workspace[2]`), for messages. */
export type SidebarLeaf =
  | {
      readonly kind: "area";
      readonly at: string;
      readonly area: string;
      /** Top-level pins only: list the area's tabs under it. */
      readonly expand: boolean;
      readonly label?: string;
      readonly icon?: string;
    }
  | {
      readonly kind: "route";
      readonly at: string;
      readonly route: string;
      readonly label?: string;
      readonly icon?: string;
    };

export type SidebarEntry =
  | SidebarLeaf
  /** `{ areas: remaining }`: every area that is not pinned. */
  | { readonly kind: "remaining"; readonly at: string }
  | {
      readonly kind: "group";
      readonly at: string;
      readonly label: string;
      readonly icon?: string;
      readonly expand: boolean;
      readonly items: readonly SidebarLeaf[];
    };

export interface SidebarConfig {
  /** Pages the owner hides on every computer (a local choice replaces this list). */
  readonly hide: readonly SidebarPage[];
  /** The General items listed first, in this order; the others follow in the default order. */
  readonly general: readonly SidebarGeneralPage[];
  /** The Workspace entries in order. `null` when the manifest does not set Workspace. */
  readonly workspace: readonly SidebarEntry[] | null;
  /** True when `general` or `workspace` is set: it replaces the legacy `dashboard.navigation` list. */
  readonly custom: boolean;
  /** The places in `hide` and `general` that repeat a page (for doctor). */
  readonly repeated: readonly string[];
}

export const EMPTY_SIDEBAR: SidebarConfig = { hide: [], general: [], workspace: null, custom: false, repeated: [] };

const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const label = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text !== "" && value.length <= 64 ? text : undefined;
};

const icon = (value: unknown): string | undefined =>
  typeof value === "string" && ICON_SET.has(value) ? value : undefined;

function readLeaf(value: unknown, at: string, nested: boolean): SidebarLeaf | null {
  const entry = record(value);
  if (entry === null) return null;
  const text = label(entry["label"]);
  const name = icon(entry["icon"]);
  const extra = { ...(text !== undefined ? { label: text } : {}), ...(name !== undefined ? { icon: name } : {}) };
  const area = entry["area"];
  if (typeof area === "string" && AREA_NAME.test(area)) {
    return { kind: "area", at, area, expand: !nested && entry["expand"] === true, ...extra };
  }
  const route = entry["route"];
  if (typeof route === "string" && route.length <= 160 && SIDEBAR_ROUTE.test(route)) {
    return { kind: "route", at, route, ...extra };
  }
  return null;
}

function readEntry(value: unknown, at: string): SidebarEntry | null {
  const entry = record(value);
  if (entry === null) return null;
  if (entry["areas"] === "remaining") return { kind: "remaining", at };
  const group = label(entry["group"]);
  if (group !== undefined) {
    const raw = Array.isArray(entry["items"]) ? (entry["items"] as unknown[]) : [];
    const items: SidebarLeaf[] = [];
    raw.slice(0, SIDEBAR_MAX_GROUP).forEach((item, index) => {
      const leaf = readLeaf(item, `${at}.items[${index}]`, true);
      if (leaf !== null) items.push(leaf);
    });
    const name = icon(entry["icon"]);
    return {
      kind: "group",
      at,
      label: group,
      expand: entry["expand"] === true,
      items,
      ...(name ? { icon: name } : {}),
    };
  }
  return readLeaf(value, at, false);
}

/**
 * The sidebar section of a manifest, leniently: whatever is not well formed is dropped (the manifest schema
 * rejects it, and the dashboard shows what can be shown). Repeats are kept, in order, so doctor can report them;
 * the dashboard keeps the first place of each.
 */
export function readSidebar(manifest: unknown): SidebarConfig {
  const section = record(record(record(manifest)?.["dashboard"])?.["sidebar"]);
  if (section === null) return EMPTY_SIDEBAR;
  const repeated: string[] = [];

  const hide: SidebarPage[] = [];
  if (Array.isArray(section["hide"])) {
    for (const [index, page] of (section["hide"] as unknown[]).entries()) {
      if (typeof page !== "string" || !PAGE_SET.has(page)) continue;
      if (hide.includes(page as SidebarPage)) repeated.push(`dashboard.sidebar.hide[${index}]`);
      else hide.push(page as SidebarPage);
    }
  }

  const general: SidebarGeneralPage[] = [];
  const generalList = Array.isArray(section["general"]) ? (section["general"] as unknown[]) : null;
  if (generalList !== null) {
    for (const [index, page] of generalList.entries()) {
      if (typeof page !== "string" || !GENERAL_SET.has(page)) continue;
      if (general.includes(page as SidebarGeneralPage)) repeated.push(`dashboard.sidebar.general[${index}]`);
      else general.push(page as SidebarGeneralPage);
    }
  }

  let workspace: SidebarEntry[] | null = null;
  if (Array.isArray(section["workspace"])) {
    workspace = [];
    for (const [index, raw] of (section["workspace"] as unknown[]).slice(0, SIDEBAR_MAX_WORKSPACE).entries()) {
      const entry = readEntry(raw, `workspace[${index}]`);
      if (entry !== null) workspace.push(entry);
    }
  }
  return { hide, general, workspace, custom: generalList !== null || workspace !== null, repeated };
}

export type SidebarRouteStatus = "ok" | "invalid" | "unknown-area" | "unknown-tab" | "unknown-view" | "not-installed";

/** The folder name of an area whose `status.md` is in the snapshot. */
function hasArea(snapshot: VaultSnapshot, name: string): boolean {
  const path = `areas/${name}/status.md`;
  return snapshot.notes.some((note) => note.path === path);
}

/**
 * Whether a route (no hash) opens something that exists: an area with a status note, a tab the area's page has, a
 * view, or Budget with finance-ledger installed. The route's page is otherwise always there.
 */
export function sidebarRouteStatus(snapshot: VaultSnapshot, route: string): SidebarRouteStatus {
  if (!SIDEBAR_ROUTE.test(route)) return "invalid";
  const [page, name, tab] = route.split("/");
  if (page === "budget") return snapshot.modules.has("finance-ledger") ? "ok" : "not-installed";
  if (page === "areas" && name !== undefined) {
    if (!hasArea(snapshot, name)) return "unknown-area";
    return tab === undefined || areaTabs(snapshot, name).some((t) => t.slug === tab) ? "ok" : "unknown-tab";
  }
  if (page === "views" && name !== undefined)
    return snapshot.views.some((v) => v.name === name) ? "ok" : "unknown-view";
  return "ok";
}

/** The place two pins share: an area pin and the route of that area are the same place. */
export function sidebarPlace(leaf: SidebarLeaf): string {
  return leaf.kind === "area" ? `areas/${leaf.area}` : leaf.route;
}

/** The route of a workspace group's own page (v0.5.1): `groups/<slug>`. Allowed for `home` and a start page only. */
export const GROUP_ROUTE = /^groups\/[a-z0-9_-]{1,64}$/;

/** The most characters of a group's page address: the same limit as any route segment. */
export const GROUP_SLUG_MAX = 64;

/**
 * The page address of a workspace group, derived from its label and nothing else: accents are dropped, runs of
 * anything but letters and digits become one hyphen, case is folded and the result is cut to 64 characters
 * (`Money & Home` is `money-home`). A label with no Latin letter or digit has no usable text, so its address is
 * `group`; two groups that share an address are told apart by order (see `sidebarGroupPages`).
 */
export function groupSlug(label: string): string {
  const slug = label
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, GROUP_SLUG_MAX)
    .replace(/-+$/, "");
  return slug === "" ? "group" : slug;
}

/** `areas/x/overview` is the area's own address when Overview is its first tab: the same place as `areas/x`. */
function canonicalPlace(snapshot: VaultSnapshot, place: string): string {
  const [page, name, tab] = place.split("/");
  if (page !== "areas" || name === undefined || tab === undefined) return place;
  const first = areaTabs(snapshot, name)[0];
  return first !== undefined && first.kind === "overview" && first.slug === tab ? `areas/${name}` : place;
}

/** A workspace group that has a page of its own (v0.5.1): every group with at least one place that exists. */
export interface SidebarGroupPage {
  /** Where the group is in the manifest (`workspace[2]`). */
  readonly at: string;
  readonly label: string;
  readonly icon?: string;
  /** The page address, `groups/<slug>`. */
  readonly slug: string;
  /**
   * False when an earlier group has the same address: that one keeps the page, this one only opens and closes in the
   * sidebar. Doctor reports it.
   */
  readonly owner: boolean;
  /** The group's places in the order written: those that exist and were not already placed above. */
  readonly members: readonly SidebarLeaf[];
}

/**
 * The groups of `dashboard.sidebar.workspace` that show something, each with its own page (v0.5.1). Nothing is
 * configured for it: the address comes from the label and the members from the group's items. Pins and groups claim
 * their places in order, exactly as the sidebar shows them, so an area pinned or grouped twice belongs to its first
 * place only. A group left with no place that exists (every item missing, not installed or already placed above) has
 * no page and does not take an address. Hiding pages is the sidebar's business and does not matter here.
 */
export function sidebarGroupPages(
  snapshot: VaultSnapshot,
  config: SidebarConfig = readSidebar(snapshot.manifest),
): SidebarGroupPage[] {
  const placed = new Set<string>();
  const claim = (leaf: SidebarLeaf): boolean => {
    const place = sidebarPlace(leaf);
    if (sidebarRouteStatus(snapshot, place) !== "ok") return false;
    const key = canonicalPlace(snapshot, place);
    if (placed.has(key)) return false;
    placed.add(key);
    return true;
  };
  const pages: SidebarGroupPage[] = [];
  const taken = new Set<string>();
  for (const entry of config.workspace ?? []) {
    if (entry.kind === "group") {
      const members = entry.items.filter((item) => claim(item));
      if (members.length === 0) continue;
      const slug = groupSlug(entry.label);
      const owner = !taken.has(slug);
      taken.add(slug);
      pages.push({
        at: entry.at,
        label: entry.label,
        ...(entry.icon !== undefined ? { icon: entry.icon } : {}),
        slug,
        owner,
        members,
      });
    } else if (entry.kind === "area" || (entry.kind === "route" && entry.route !== "areas")) {
      // `{ route: areas }` only says where the Areas list goes: it places nothing.
      claim(entry);
    }
  }
  return pages;
}

/**
 * Warnings for `dashboard.sidebar` (every one is a warning: the sidebar shows what it can). A pinned area or route
 * that does not exist or is not installed is skipped; a page, area or route placed twice keeps its first place; more
 * than one `{ areas: remaining }` counts once. Nothing here makes the sidebar fail: an unusable section falls back to
 * the default sidebar.
 */
export function sidebarIssues(snapshot: VaultSnapshot): DataIssue[] {
  const config = readSidebar(snapshot.manifest);
  const issues: DataIssue[] = [];
  const warn = (code: "framework.sidebar-unknown-route" | "framework.sidebar-duplicate", at: string, text: string) =>
    issues.push(
      issue(
        code,
        MANIFEST_FILE,
        text,
        { field: at.startsWith("dashboard.") ? at : `dashboard.sidebar.${at}` },
        "warning",
      ),
    );

  for (const at of config.repeated)
    warn("framework.sidebar-duplicate", at, "A page is listed more than once: the first place wins");

  const placed = new Set<string>();
  let remaining = false;
  const checkLeaf = (leaf: SidebarLeaf) => {
    const place = sidebarPlace(leaf);
    const status = sidebarRouteStatus(snapshot, place);
    if (status !== "ok") {
      const text =
        status === "unknown-area"
          ? `"${place.split("/")[1]}" matches no area (areas/${place.split("/")[1]}/status.md): it is skipped`
          : status === "unknown-tab"
            ? `"${place}" names a tab the area page does not have: it is skipped`
            : status === "unknown-view"
              ? `"${place}" matches no view: it is skipped`
              : status === "not-installed"
                ? `"${place}" needs the finance-ledger module, which is not installed: it is skipped`
                : `"${place}" is not a dashboard route: it is skipped`;
      warn("framework.sidebar-unknown-route", leaf.at, text);
      return;
    }
    if (placed.has(place))
      warn("framework.sidebar-duplicate", leaf.at, `"${place}" is placed more than once: the first place wins`);
    placed.add(place);
  };
  for (const page of sidebarGroupPages(snapshot, config)) {
    if (!page.owner)
      warn(
        "framework.sidebar-duplicate",
        page.at,
        `The group "${page.label}" has the same page address as an earlier group (groups/${page.slug}): the first group keeps the page, this one only opens and closes`,
      );
  }
  for (const entry of config.workspace ?? []) {
    if (entry.kind === "remaining") {
      if (remaining)
        warn(
          "framework.sidebar-duplicate",
          entry.at,
          "`areas: remaining` is listed more than once: the first place wins",
        );
      remaining = true;
    } else if (entry.kind === "group") {
      for (const leaf of entry.items) checkLeaf(leaf);
    } else {
      checkLeaf(entry);
    }
  }
  return issues;
}
