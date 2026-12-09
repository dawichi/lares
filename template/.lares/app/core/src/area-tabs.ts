/**
 * Area page tabs (LARES-064, ADR 0019). Defaults come from what the area has: Overview (its status note and the
 * views placed without a tab), one tab per tab label named by its views' placements, and Data when the area has
 * datasets or registries under its folder. `tabs:` in the area's status.md frontmatter declares the order and
 * labels; a declared tab with no views stays (it shows an empty state). Pure.
 */
import type { VaultSnapshot } from "./snapshot.ts";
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

export function areaTabs(snapshot: VaultSnapshot, area: string): AreaTab[] {
  const views = snapshot.views
    .filter((v) => typeof v.placement === "object" && v.placement.area === area)
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const tabOf = (v: ViewRecord) => {
    const tab = typeof v.placement === "object" ? v.placement.tab : undefined;
    return tab === undefined || tabSlug(tab) === tabSlug(OVERVIEW) ? OVERVIEW : tab;
  };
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
        views: views.filter((v) => tabSlug(tabOf(v)) === slug),
        tables: kind === "data" ? tables : [],
      };
    });
}
