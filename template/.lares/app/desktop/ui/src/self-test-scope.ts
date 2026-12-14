/**
 * Which view checks `--self-test` runs (LARES-067). The full walkthrough asserts the demo vault's fictional
 * content (its areas, ledger, charts and agent commits), so on any other vault, such as a fresh one from
 * /setup, most of its waits run to their limit and the whole test outlived the app's timeout. Any other vault
 * gets the checks that hold for every vault, with a bounded worst case.
 */
import { parseYamlMapping } from "@lares/core";

export type SelfTestScope = "demo" | "any";

/** The demo vault's manifest names it `demo-vault` (demo-vault/.lares/manifest.yaml). */
export function selfTestScope(manifest: string | null): SelfTestScope {
  if (manifest === null) return "any";
  const parsed = parseYamlMapping(manifest);
  if (!parsed.ok) return "any";
  const vault = parsed.value["vault"];
  return typeof vault === "object" && vault !== null && (vault as Record<string, unknown>)["name"] === "demo-vault"
    ? "demo"
    : "any";
}

/** Pages every vault has, with the h1 each must show: [route, title]. */
export const ANY_VAULT_VIEWS: readonly (readonly [string, string])[] = [
  ["#/daily", "Daily"],
  ["#/knowledge", "Knowledge"],
  ["#/agenda", "Agenda"],
  ["#/agenda/list", "Agenda"],
  ["#/agenda/board", "Agenda"],
  ["#/agenda/calendar", "Agenda"],
  ["#/areas", "Areas"],
  ["#/data", "Raw data"],
  ["#/data/registry/loops", "loops"],
  ["#/issues", "Data issues"],
  ["#/views", "Views"],
  ["#/changes", "Changes"],
  ["#/settings", "Settings"],
];

/** The longest a page may take to settle in the self-test (settled(): 100 polls of 50 ms). */
export const SETTLE_LIMIT_MS = 5000;

/** Worst case for the any-vault walkthrough: every page at its limit, plus the startup and fixed checks. */
export const ANY_VAULT_WORST_CASE_MS = (ANY_VAULT_VIEWS.length + 1) * SETTLE_LIMIT_MS + 10_000;
