/**
 * Area page tabs (LARES-064, ADR 0019). Defaults come from what the area has: Overview (its status note and the
 * views placed without a tab), one tab per tab label named by its views' placements, and Data when the area has
 * datasets or registries under its folder. `tabs:` in the area's status.md frontmatter declares the order and
 * labels; a declared tab with no views stays (it shows an empty state). `view_order:` (v0.4.7) orders the views
 * inside a tab; it never moves, hides or adds a view. Pure.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { VaultSnapshot } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";
import type { ViewRecord } from "./views.ts";

export interface AreaTab {
  /** The route segment: the label in lowercase words with dashes (`overview`, `costs`, `data`). */
  readonly slug: string;
  readonly label: string;
  readonly kind: "overview" | "views" | "data";
  readonly views: readonly ViewRecord[];
  /** Data tab: the area's tables. */
  readonly tables: readonly { readonly kind: "registry" | "dataset"; readonly name: string; readonly path: string }[];
}

export const OVERVIEW = "Overview";
export const DATA = "Data";

export function tabSlug(label: string): string {
  return (
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "tab"
  );
}

/** The tab label a view sits on: its placement's tab, Overview when it has none. */
function tabOf(v: ViewRecord): string {
  const tab = typeof v.placement === "object" ? v.placement.tab : undefined;
  return tab === undefined || tabSlug(tab) === tabSlug(OVERVIEW) ? OVERVIEW : tab;
}

/** One `view_order` entry as written: the tab label, its slug and the view names in the written order. */
export interface ViewOrderEntry {
  readonly key: string;
  readonly slug: string;
  readonly names: readonly string[];
}

/**
 * The `view_order` of a status note's frontmatter, leniently: a value that is not a mapping gives nothing, a key
 * whose value is not a list is skipped, and anything in a list that is not a non-empty string is dropped (the
 * schema reports those). Keys and names keep their written order, repeats included.
 */
export function readViewOrder(frontmatter: Readonly<Record<string, unknown>> | undefined): ViewOrderEntry[] {
  const raw = frontmatter?.["view_order"];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const entries: ViewOrderEntry[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (key === "" || !Array.isArray(value)) continue;
    const names = (value as unknown[]).filter((n): n is string => typeof n === "string" && n !== "");
    entries.push({ key, slug: tabSlug(key), names });
  }
  return entries;
}

/**
 * The order that takes effect: per tab slug (Overview included, any letter case), the exact view names, each
 * once. A tab written twice (`Costs` and `costs`) counts at its first place.
 */
function effectiveViewOrder(entries: readonly ViewOrderEntry[]): Map<string, string[]> {
  const order = new Map<string, string[]>();
  for (const entry of entries) {
    if (!order.has(entry.slug)) order.set(entry.slug, [...new Set(entry.names)]);
  }
  return order;
}

/**
 * The view order an area declares in its status.md, by tab slug. A UI tells an explicitly ordered Overview with
 * `.has("overview")`. Empty when the area has no `view_order`.
 */
export function areaViewOrder(snapshot: VaultSnapshot, area: string): ReadonlyMap<string, readonly string[]> {
  const status = snapshot.notes.find((n) => n.path === `areas/${area}/status.md`);
  return effectiveViewOrder(readViewOrder(status?.frontmatter));
}

/**
 * The views of one tab: those named by `names` first, in that order, then the rest in their given order. A name
 * that is not among the views (unknown, or on another tab) or repeated is skipped: no view is dropped or doubled.
 */
function orderedViews(views: readonly ViewRecord[], names: readonly string[] | undefined): ViewRecord[] {
  if (names === undefined || names.length === 0 || views.length < 2) return [...views];
  const byName = new Map(views.map((v) => [v.name, v]));
  const first = new Set<ViewRecord>();
  const listed: ViewRecord[] = [];
  for (const name of names) {
    const view = byName.get(name);
    if (view !== undefined && !first.has(view)) {
      first.add(view);
      listed.push(view);
    }
  }
  return [...listed, ...views.filter((v) => !first.has(v))];
}

export function areaTabs(snapshot: VaultSnapshot, area: string): AreaTab[] {
  const views = snapshot.views
    .filter((v) => typeof v.placement === "object" && v.placement.area === area)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const prefix = `areas/${area}/`;
  const tables = [
    ...snapshot.registries
      .filter((r) => r.path.startsWith(prefix))
      .map((r) => ({ kind: "registry" as const, name: r.schema, path: r.path })),
    ...[...snapshot.datasets.values()]
      .filter((d) => d.path.startsWith(prefix))
      .map((d) => ({ kind: "dataset" as const, name: d.name, path: d.path })),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));

  const status = snapshot.notes.find((n) => n.path === `${prefix}status.md`);
  const declared = Array.isArray(status?.frontmatter["tabs"])
    ? (status.frontmatter["tabs"] as unknown[]).filter((t): t is string => typeof t === "string")
    : [];
  const viewOrder = effectiveViewOrder(readViewOrder(status?.frontmatter));
  const labels: string[] = [];
  const add = (label: string) => {
    if (!labels.some((l) => tabSlug(l) === tabSlug(label))) labels.push(label);
  };
  for (const label of declared) add(label);
  add(OVERVIEW);
  for (const v of views) add(tabOf(v));
  if (tables.length > 0) add(DATA);
  // Undeclared built-ins keep their usual places: Overview first, Data last.
  const ordered = labels;
  if (!declared.some((l) => tabSlug(l) === tabSlug(OVERVIEW))) {
    ordered.splice(
      ordered.findIndex((l) => tabSlug(l) === tabSlug(OVERVIEW)),
      1,
    );
    ordered.unshift(OVERVIEW);
  }
  if (tables.length > 0 && !declared.some((l) => tabSlug(l) === tabSlug(DATA))) {
    ordered.splice(
      ordered.findIndex((l) => tabSlug(l) === tabSlug(DATA)),
      1,
    );
    ordered.push(DATA);
  }
  return ordered
    .filter((label) => tabSlug(label) !== tabSlug(DATA) || tables.length > 0)
    .map((label) => {
      const slug = tabSlug(label);
      const kind = slug === tabSlug(OVERVIEW) ? "overview" : slug === tabSlug(DATA) ? "data" : "views";
      return {
        slug,
        label,
        kind,
        views: orderedViews(
          views.filter((v) => tabSlug(tabOf(v)) === slug),
          viewOrder.get(slug),
        ),
        tables: kind === "data" ? tables : [],
      };
    });
}

const STATUS = /^areas\/([^/]+)\/status\.md$/;
const VIEW_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Warnings for `view_order` in the status notes, once the views are read (every one is a warning: the order that
 * can be applied is applied, the rest is skipped): a tab the area does not have, a tab written twice, a view
 * named twice in a tab, a name that is no view, and a view that is not on that tab of that area. A name that is
 * not a view-name slug is the schema's to report. Only areas that write `view_order` are looked at.
 */
export function viewOrderIssues(snapshot: VaultSnapshot): DataIssue[] {
  const issues: DataIssue[] = [];
  let byName: ReadonlyMap<string, ViewRecord> | undefined;
  for (const note of snapshot.notes) {
    const area = STATUS.exec(note.path)?.[1];
    if (area === undefined) continue;
    const entries = readViewOrder(note.frontmatter);
    if (entries.length === 0) continue;
    byName ??= new Map(snapshot.views.map((v) => [v.name, v]));
    const tabs = new Set(areaTabs(snapshot, area).map((t) => t.slug));
    const seenTabs = new Set<string>();
    const warn = (code: Parameters<typeof issue>[0], key: string, message: string) =>
      issues.push(issue(code, note.path as VaultPath, message, { field: `view_order.${key}` }, "warning"));
    for (const { key, slug, names } of entries) {
      if (seenTabs.has(slug)) {
        warn("framework.view-order-duplicate", key, `Tab "${key}" is listed more than once: the first list is used`);
        continue;
      }
      seenTabs.add(slug);
      if (!tabs.has(slug)) {
        warn("framework.view-order-unknown-tab", key, `Area "${area}" has no tab "${key}": its list is skipped`);
        continue;
      }
      const seenNames = new Set<string>();
      for (const name of names) {
        if (seenNames.has(name)) {
          warn("framework.view-order-duplicate", key, `View "${name}" is listed more than once under "${key}"`);
          continue;
        }
        seenNames.add(name);
        const view = byName.get(name);
        if (view === undefined) {
          if (VIEW_NAME.test(name)) {
            warn(
              "framework.view-order-unknown-view",
              key,
              `"${name}" matches no view (.lares/views/${name}.view.yaml)`,
            );
          }
        } else if (
          typeof view.placement !== "object" ||
          view.placement.area !== area ||
          tabSlug(tabOf(view)) !== slug
        ) {
          warn(
            "framework.view-order-misplaced-view",
            key,
            `View "${name}" is not placed on tab "${key}" of area "${area}": it is skipped`,
          );
        }
      }
    }
  }
  return issues;
}
