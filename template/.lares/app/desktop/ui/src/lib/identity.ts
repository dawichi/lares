import { appDisplayName } from "@lares/core";
import { href, parseRoute, type Route } from "../router.ts";

/**
 * A route written as in the manifest (no hash) as a route, or null for anything the sidebar and home may not use.
 * A group's page (`groups/<slug>`, v0.5.1) is a start page only: pins and navigation links never use it, so a group
 * can't hold a group or itself.
 */
export function destination(
  value: unknown,
  ledger: boolean,
  options: { readonly groups?: boolean } = {},
): Route | null {
  if (typeof value !== "string" || value.length > 160 || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+){0,2}$/.test(value))
    return null;
  const path = `#/${value}`;
  const route = parseRoute(path);
  if (
    href(route) !== path ||
    (!ledger && route.view === "budget") ||
    route.view === "note" ||
    (route.view === "changes" && route.commit) ||
    (route.view === "data" && route.kind) ||
    (route.view === "groups" && options.groups !== true)
  )
    return null;
  return route;
}

export function identity(manifest: unknown, ledger: boolean) {
  const config = (manifest as { dashboard?: { home?: unknown; navigation?: unknown } } | null)?.dashboard;
  const links: { label: string; to: Route }[] = [];
  const seen = new Set<string>();
  if (Array.isArray(config?.navigation)) {
    for (const entry of config.navigation.slice(0, 32)) {
      const to = destination(entry?.route, ledger);
      if (
        !to ||
        seen.has(href(to)) ||
        typeof entry?.label !== "string" ||
        !entry.label.trim() ||
        entry.label.length > 64
      )
        continue;
      seen.add(href(to));
      links.push({ label: entry.label.trim(), to });
    }
  }
  return {
    name: appDisplayName(manifest),
    home: destination(config?.home, ledger, { groups: true }) ?? ({ view: "daily" } as Route),
    links,
  };
}
