/**
 * The pages the dashboard can open on (docs/operations/sidebar-settings.md): a built-in page, an area and each of
 * its tabs, or one view. The choice is stored as text without `#/` (`areas/health/charts`, core `isStartRoute`);
 * here it is checked against the brain as it is now, so a stored choice for an area, tab or view that is gone
 * simply falls back to the brain's own home page. Pure: no DOM.
 */
import {
  areaTabs,
  HIDEABLE_PAGES,
  type HideablePage,
  isStartRoute,
  type VaultPath,
  type VaultSnapshot,
} from "@lares/core";
import { href, parseRoute, type Route } from "../router.ts";
import { groupPages, PAGE_LABELS } from "./sidebar-model.ts";
import { areas } from "./vault-model.ts";
import { areaTabRoute } from "./view-groups.ts";

export interface StartOption {
  /** The stored text. */
  readonly value: string;
  readonly label: string;
  readonly group: "Pages" | "Areas" | "Groups" | "Views";
}

export interface StartContext {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  /** The Budget page exists only with the finance-ledger module. */
  readonly ledger: boolean;
}

/** The pages that exist in this brain: Budget needs the finance-ledger module. */
export function availablePages(ledger: boolean): HideablePage[] {
  return HIDEABLE_PAGES.filter((page) => page !== "budget" || ledger);
}

/** Every page the brain can open on, in the order the choice is listed. Names the stored text can't hold are left out. */
export function startOptions({ snapshot, files, ledger }: StartContext): StartOption[] {
  const options: StartOption[] = availablePages(ledger).map((page) => ({
    value: page,
    label: PAGE_LABELS[page],
    group: "Pages",
  }));
  for (const area of areas(snapshot, files)) {
    const tabs = areaTabs(snapshot, area.name);
    for (const tab of tabs) {
      const route = areaTabRoute(area.name, tabs, tab);
      const value = href(route).slice(2);
      if (!isStartRoute(value)) continue;
      options.push({
        value,
        label: tabs.length > 1 ? `${area.title} · ${tab.label}` : area.title,
        group: "Areas",
      });
    }
  }
  // A workspace group's page (v0.5.1). A group that shares its address with an earlier one has no page to open on.
  for (const page of groupPages({ snapshot, areas: areas(snapshot, files), ledger, labelOf: () => "" })) {
    const value = href({ view: "groups", slug: page.slug }).slice(2);
    if (page.owner && isStartRoute(value)) options.push({ value, label: page.label, group: "Groups" });
  }
  for (const view of snapshot.views) {
    const value = href({ view: "views", name: view.name }).slice(2);
    if (isStartRoute(value)) options.push({ value, label: view.title ?? view.name, group: "Views" });
  }
  return options;
}

/** The route a stored startup choice opens, or `null` when it no longer matches a page of this brain. */
export function startRoute(value: string | undefined, context: StartContext): Route | null {
  if (value === undefined || !isStartRoute(value)) return null;
  return startOptions(context).some((option) => option.value === value) ? parseRoute(`#/${value}`) : null;
}

/**
 * The brain's own start page, `dashboard.home`, once it has been checked against the brain as it is now: a group page
 * that no longer exists (the group was renamed, emptied or removed) falls back to Daily, never a missing page. Any
 * other route is left as it is.
 */
export function homeRoute(home: Route, context: StartContext | null): Route {
  if (home.view !== "groups" || context === null) return home;
  const value = href(home).slice(2);
  return startOptions(context).some((option) => option.value === value) ? home : { view: "daily" };
}
