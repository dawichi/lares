/** Hash routes (spec/ui.md, Layout): back, forward and reload keep the view. */
import { useEffect, useState } from "react";

export type Route =
  | { readonly view: "agenda"; readonly mode: "list" | "board" }
  | { readonly view: "areas"; readonly area?: string }
  | { readonly view: "data"; readonly kind?: "registry" | "dataset"; readonly name?: string }
  | { readonly view: "views"; readonly name?: string }
  | { readonly view: "issues" }
  | { readonly view: "budget" }
  | { readonly view: "changes"; readonly commit?: string };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  switch (parts[0]) {
    case "areas":
      return parts[1] ? { view: "areas", area: parts[1] } : { view: "areas" };
    case "data":
      return (parts[1] === "registry" || parts[1] === "dataset") && parts[2]
        ? { view: "data", kind: parts[1], name: parts[2] }
        : { view: "data" };
    case "issues":
      return { view: "issues" };
    case "budget":
      return { view: "budget" };
    case "changes":
      return parts[1] ? { view: "changes", commit: parts[1] } : { view: "changes" };
    case "views":
      return parts[1] ? { view: "views", name: parts[1] } : { view: "views" };
    default:
      return { view: "agenda", mode: parts[1] === "board" ? "board" : "list" };
  }
}

export function href(route: Route): string {
  switch (route.view) {
    case "agenda":
      return route.mode === "board" ? "#/agenda/board" : "#/agenda";
    case "areas":
      return route.area === undefined ? "#/areas" : `#/areas/${encodeURIComponent(route.area)}`;
    case "data":
      return route.kind === undefined || route.name === undefined
        ? "#/data"
        : `#/data/${route.kind}/${encodeURIComponent(route.name)}`;
    case "views":
      return route.name === undefined ? "#/views" : `#/views/${encodeURIComponent(route.name)}`;
    case "issues":
      return "#/issues";
    case "budget":
      return "#/budget";
    case "changes":
      return route.commit === undefined ? "#/changes" : `#/changes/${encodeURIComponent(route.commit)}`;
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
