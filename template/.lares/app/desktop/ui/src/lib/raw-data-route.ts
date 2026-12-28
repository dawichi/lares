/**
 * Where "Open in Raw data" goes for an agenda item. Several registry files can share one schema (a registry per
 * area), and Raw data names a registry by its schema, so the route also carries the item's own file when its schema
 * is shared: without it the page would show the first file. A single registry file, a dataset (named uniquely) and
 * a note (no table) keep their plain addresses. Pure (test/raw-data-route.test.ts).
 */
import type { AgendaItem, VaultSnapshot } from "@lares/core";
import { href } from "../router.ts";
import type { Table } from "./vault-model.ts";

/** The Raw data address of the table behind an item, or null for a note, which has no table. */
export function rawDataHref(item: AgendaItem, snapshot: VaultSnapshot): string | null {
  const { kind, name } = item.source;
  if (kind === "note") return null;
  const shared = kind === "registry" && snapshot.registries.filter((r) => r.schema === name).length > 1;
  return href({ view: "data", kind, name, tablePath: shared ? item.path : undefined });
}

/** The table a Raw data address names: a given file wins; without one, the first table of that kind and name. */
export function findTable(
  all: readonly Table[],
  kind: "registry" | "dataset",
  name: string,
  tablePath?: string,
): Table | undefined {
  return all.find((t) => t.kind === kind && t.name === name && (!tablePath || t.path === tablePath));
}
