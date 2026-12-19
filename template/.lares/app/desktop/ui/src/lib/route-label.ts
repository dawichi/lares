/** The human name of a page, for "Back to <name>": the title the reader saw there, not its address. */
import { areaTabs, parseMarkdown, type VaultPath, type VaultSnapshot } from "@lares/core";
import { href, type Route } from "../router.ts";
import { humanize, leadingTitle } from "./vault-links.ts";
import { areas } from "./vault-model.ts";

export interface LabelContext {
  readonly snapshot: VaultSnapshot | null;
  readonly files: ReadonlyMap<VaultPath, string>;
  /** The vault's own navigation names (`dashboard.navigation`): the reader's words win. */
  readonly links: readonly { readonly label: string; readonly to: Route }[];
}

const MAX = 60;
const MODES = { list: "List", board: "Board", calendar: "Calendar" } as const;

export function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX ? `${flat.slice(0, MAX - 1).trimEnd()}…` : flat;
}

export function routeLabel(route: Route, context: LabelContext): string {
  const custom = context.links.find((link) => href(link.to) === href(route));
  if (custom !== undefined) return clip(custom.label);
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
    case "note": {
      const text = files.get(route.path as VaultPath);
      const fallback = humanize(route.path.split("/").at(-1) ?? route.path);
      if (text === undefined) return fallback;
      return leadingTitle(parseMarkdown(route.path as VaultPath, text).body) ?? fallback;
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
