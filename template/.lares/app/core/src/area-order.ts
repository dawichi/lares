/**
 * Dashboard area order (`dashboard.area_order` in the manifest): area folder names, listed first in that order.
 * Areas not listed follow, alphabetically by visible title (the default order). The list never hides an area and
 * a name that matches no area is only a doctor warning. Pure.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { VaultPath } from "./vault-path.ts";

const STATUS = /^areas\/([^/]+)\/status\.md$/;
const MANIFEST_FILE = ".lares/manifest.yaml" as VaultPath;

/** The listed names, in order, as written: anything that is not a non-empty string is ignored. */
export function areaOrder(manifest: Readonly<Record<string, unknown>> | null): string[] {
  const dashboard = manifest?.["dashboard"];
  if (dashboard === null || typeof dashboard !== "object" || Array.isArray(dashboard)) return [];
  const list = (dashboard as Record<string, unknown>)["area_order"];
  return Array.isArray(list) ? list.filter((n): n is string => typeof n === "string" && n !== "") : [];
}

/**
 * Listed areas first (a name listed twice counts at its first place), then every other area by title, then name.
 * Nothing is dropped or repeated: the result holds exactly the given areas.
 */
export function orderAreas<T extends { readonly name: string; readonly title: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  const rank = new Map<string, number>();
  for (const name of order) if (!rank.has(name)) rank.set(name, rank.size);
  const at = (item: T) => rank.get(item.name) ?? Number.POSITIVE_INFINITY;
  return [...items].sort((a, b) => {
    const [ra, rb] = [at(a), at(b)];
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a.title.localeCompare(b.title) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
}

/** Warnings for names in `dashboard.area_order` that match no `areas/<name>/status.md`, or are listed twice. */
export function areaOrderIssues(
  manifest: Readonly<Record<string, unknown>> | null,
  files: Iterable<VaultPath>,
): DataIssue[] {
  const order = areaOrder(manifest);
  if (order.length === 0) return [];
  const known = new Set<string>();
  for (const path of files) {
    const name = STATUS.exec(path)?.[1];
    if (name !== undefined) known.add(name);
  }
  const seen = new Set<string>();
  const issues: DataIssue[] = [];
  for (const name of order) {
    const field = "dashboard.area_order";
    if (seen.has(name)) {
      issues.push(
        issue(
          "framework.area-order-duplicate",
          MANIFEST_FILE,
          `"${name}" is listed more than once`,
          { field },
          "warning",
        ),
      );
    } else if (!known.has(name)) {
      issues.push(
        issue(
          "framework.area-order-unknown",
          MANIFEST_FILE,
          `"${name}" matches no area (areas/${name}/status.md): it is skipped`,
          { field },
          "warning",
        ),
      );
    }
    seen.add(name);
  }
  return issues;
}
