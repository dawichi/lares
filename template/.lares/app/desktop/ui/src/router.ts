/** Hash routes (spec/ui.md, Layout): back, forward and reload keep the view. */
import { useEffect, useState } from "react";

export type AgendaMode = "list" | "board" | "calendar";

export type Route =
  | { readonly view: "daily" }
  | { readonly view: "knowledge" }
  /** `mode` is absent on `#/agenda`: the Agenda view setting decides. */
  | { readonly view: "agenda"; readonly mode?: AgendaMode }
  | { readonly view: "areas"; readonly area?: string; readonly tab?: string }
  | { readonly view: "note"; readonly path: string }
  | {
      readonly view: "data";
      readonly kind?: "registry" | "dataset";
      readonly name?: string;
      readonly line?: number;
      readonly tablePath?: string | undefined;
    }
  | { readonly view: "views"; readonly name?: string }
  | { readonly view: "issues" }
  | { readonly view: "budget" }
  | { readonly view: "changes"; readonly commit?: string }
  | { readonly view: "settings" };

const MODES: readonly string[] = ["list", "board", "calendar"];

export function parseRoute(hash: string): Route {
  const parts = hash
    .replace(/^#\/?/, "")
    .split("/")
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  switch (parts[0]) {
    case "":
    case "daily":
      return { view: "daily" };
    case "knowledge":
      return { view: "knowledge" };
    case "areas":
      return parts[1] ? { view: "areas", area: parts[1], ...(parts[2] ? { tab: parts[2] } : {}) } : { view: "areas" };
    case "notes": {
      const path = parts.slice(1).join("/");
      return path.endsWith(".md") ? { view: "note", path } : { view: "areas" };
    }
    case "data":
      return (parts[1] === "registry" || parts[1] === "dataset") && parts[2]
        ? {
            view: "data",
            kind: parts[1],
            name: parts[2],
            ...(parts[4] ? { tablePath: parts[4] } : {}),
            ...(/^[1-9]\d*$/.test(parts[3] ?? "") ? { line: Number(parts[3]) } : {}),
          }
        : { view: "data" };
    case "issues":
      return { view: "issues" };
    case "budget":
      return { view: "budget" };
    case "settings":
      return { view: "settings" };
    case "changes":
      return parts[1] ? { view: "changes", commit: parts[1] } : { view: "changes" };
    case "views":
      return parts[1] ? { view: "views", name: parts[1] } : { view: "views" };
    default:
      return parts[0] === "agenda" && MODES.includes(parts[1] ?? "")
        ? { view: "agenda", mode: parts[1] as AgendaMode }
        : { view: "agenda" };
  }
}

export function href(route: Route): string {
  switch (route.view) {
    case "daily":
      return "#/daily";
    case "knowledge":
      return "#/knowledge";
    case "agenda":
      return route.mode === undefined ? "#/agenda" : `#/agenda/${route.mode}`;
    case "areas":
      return route.area === undefined
        ? "#/areas"
        : `#/areas/${encodeURIComponent(route.area)}${route.tab === undefined ? "" : `/${encodeURIComponent(route.tab)}`}`;
    case "note":
      return `#/notes/${route.path.split("/").map(encodeURIComponent).join("/")}`;
    case "data":
      return route.kind === undefined || route.name === undefined
        ? "#/data"
        : `#/data/${route.kind}/${encodeURIComponent(route.name)}${route.tablePath ? `/${route.line ?? "all"}/${encodeURIComponent(route.tablePath)}` : route.line ? `/${route.line}` : ""}`;
    case "views":
      return route.name === undefined ? "#/views" : `#/views/${encodeURIComponent(route.name)}`;
    case "issues":
      return "#/issues";
    case "budget":
      return "#/budget";
    case "settings":
      return "#/settings";
    case "changes":
      return route.commit === undefined ? "#/changes" : `#/changes/${encodeURIComponent(route.commit)}`;
  }
}

export function useRoute(home: Route): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => {
      setHash(window.location.hash);
      // A new page starts at the top, like any navigation.
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash === "" || hash === "#/" ? home : parseRoute(hash);
}
