/**
 * Hash routes (spec/ui.md, Layout): back, forward and reload keep the view. A detail page's Back link goes where
 * the visit came from (`lib/navigation.ts`), and to the page's fixed parent when that isn't known.
 */
import { type MouseEvent, useEffect, useState, useSyncExternalStore } from "react";
import { isEditable, Navigation, type NavigationEnv, type Origin, overlayOpen, Shortcuts } from "./lib/navigation.ts";
import { isDesktopOrigin } from "./lib/origin.ts";

export type AgendaMode = "list" | "board" | "calendar";

export type Route =
  | { readonly view: "daily" }
  | { readonly view: "knowledge" }
  /** `mode` is absent on `#/agenda`: the Agenda view setting decides. */
  | { readonly view: "agenda"; readonly mode?: AgendaMode }
  | { readonly view: "areas"; readonly area?: string; readonly tab?: string }
  /** A workspace group's page (v0.5.1): its address is derived from the group's label (core `groupSlug`). */
  | { readonly view: "groups"; readonly slug: string }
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
const GROUP_SLUG = /^[a-z0-9_-]{1,64}$/;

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
    case "groups":
      // `#/groups` alone is no page: the Areas list is the closest one.
      return parts[1] && parts.length === 2 && GROUP_SLUG.test(parts[1])
        ? { view: "groups", slug: parts[1] }
        : { view: "areas" };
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
    case "groups":
      return `#/groups/${encodeURIComponent(route.slug)}`;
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

/** The home route: the page `#/` and an empty address show. */
let homeRoute: Route = { view: "daily" };

function resolve(hash: string): Route {
  return hash === "" || hash === "#/" ? homeRoute : parseRoute(hash);
}

/** An address as the page it shows: `#/` and the home page's own address are the same page. */
function canonical(hash: string): string {
  return href(resolve(hash));
}

/** The page the address names now, written as the shell's `data-route` writes it. */
export function addressedPage(): string {
  return canonical(window.location.hash);
}

function browser(): NavigationEnv {
  const root = document.documentElement;
  return {
    history: {
      get state() {
        return window.history.state as unknown;
      },
      replaceState: (data, unused) => window.history.replaceState(data, unused),
      back: () => window.history.back(),
      forward: () => window.history.forward(),
    },
    location: {
      get hash() {
        return window.location.hash;
      },
    },
    token: () => {
      const bytes = crypto.getRandomValues(new Uint8Array(10));
      return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
    },
    now: () => performance.now(),
    scrollPosition: () => ({ x: window.scrollX, y: window.scrollY }),
    scrollTo: (x, y) => window.scrollTo(x, y),
    extent: () => ({ maxY: Math.max(0, root.scrollHeight - window.innerHeight), height: root.scrollHeight }),
    frame: (callback) => {
      const id = window.requestAnimationFrame(callback);
      return () => window.cancelAnimationFrame(id);
    },
    later: (callback, ms) => {
      const id = window.setTimeout(callback, ms);
      return () => window.clearTimeout(id);
    },
    focusIdle: () => {
      const active = document.activeElement;
      return active === null || active === document.body || active === root || !active.isConnected;
    },
    focusOrigin: (origin) => {
      for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-route] a")) {
        if (link.getAttribute(origin.attribute) !== origin.value) continue;
        link.focus({ preventScroll: true });
        return document.activeElement === link;
      }
      return false;
    },
    navigate: (hash) => {
      window.location.hash = hash;
    },
  };
}

/** The link a click went through, if it is one to come back to: a page link inside the content, not Back itself. */
function originOf(event: Event): Origin | null {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (link === null || link.hasAttribute("data-page-back")) return null;
  // An expand link may sit in a menu, which renders outside the page content.
  const view = link.getAttribute("data-expand-view");
  if (view !== null && view !== "") return { attribute: "data-expand-view", value: view };
  if (link.closest("[data-route]") === null) return null;
  const target = link.getAttribute("href");
  return target?.startsWith("#/") === true ? { attribute: "href", value: target } : null;
}

let instance: Navigation | null = null;

/** One per document, started before the first route is read, so its listeners run before the page's own. */
function navigation(): Navigation {
  if (instance !== null) return instance;
  const nav = new Navigation(browser());
  instance = nav;
  try {
    // The page restores its own scroll (including async content); the browser's guess would fight it.
    window.history.scrollRestoration = "manual";
  } catch {
    // an environment without it keeps the default
  }
  window.addEventListener("popstate", () => nav.sync());
  window.addEventListener("hashchange", () => nav.sync());
  document.addEventListener(
    "click",
    (event) => {
      nav.noteClick(originOf(event));
      if (event.target instanceof Element && event.target.closest("a")?.getAttribute("href") === window.location.hash)
        window.setTimeout(() => nav.repairCurrent(), 0);
    },
    { capture: true },
  );
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"] as const) {
    window.addEventListener(type, () => nav.interrupt(), { capture: true, passive: true });
  }
  nav.start();
  const keys = new Shortcuts(
    nav,
    { desktop: isDesktopOrigin(window.location), overlayOpen: () => overlayOpen(document), editable: isEditable },
    canonical,
    expandedFrom,
  );
  // Capture sees the page before any handler reacts; bubble runs after the page's own handlers had their say.
  window.addEventListener("keydown", (event) => keys.keyCapture(event), { capture: true });
  window.addEventListener("keydown", (event) => keys.keyBubble(event));
  window.addEventListener("mousedown", (event) => keys.mouseDown(event), { capture: true });
  window.addEventListener("mouseup", (event) => keys.mouseUp(event), { capture: true });
  window.addEventListener("auxclick", (event) => keys.auxClick(event), { capture: true });
  return nav;
}

/** Escape leaves a view only when it was opened through the expand link of the area page it would return to. */
function expandedFrom(before: string, here: string, via: Origin): boolean {
  const from = resolve(before);
  const to = resolve(here);
  return (
    via.attribute === "data-expand-view" &&
    from.view === "areas" &&
    from.area !== undefined &&
    to.view === "views" &&
    to.name === via.value
  );
}

/** The names of pages, set by the app once the vault is read: "Back to <name>" says where Back really goes. */
let nameOf: ((route: Route) => string) | null = null;

export function setRouteNamer(namer: (route: Route) => string): void {
  nameOf = namer;
}

export interface BackLink {
  readonly href: string;
  readonly label: string;
  /** Present only when a plain click should go back in the history instead of following the address. */
  readonly onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * The target of a page's Back link. `fallback` is the page's fixed parent: it applies on a deep link, after a
 * reload, or when the previous entry is not verified. Otherwise Back returns to the page the visit came from, with
 * that page's real address (so it also works opened elsewhere) and name.
 */
export function useBack(fallback: { readonly href: string; readonly label: string }): BackLink {
  const nav = navigation();
  useSyncExternalStore(nav.subscribe, nav.version);
  const before = nav.contextual(canonical);
  if (before === null || nameOf === null) return fallback;
  const route = resolve(before.hash);
  return {
    href: href(route),
    label: `Back to ${nameOf(route)}`,
    onClick: (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.altKey) return;
      if (nav.back(canonical)) event.preventDefault();
    },
  };
}

export function useRoute(home: Route): Route {
  const nav = navigation();
  homeRoute = home;
  const [hash, setHash] = useState(() => window.location.hash);
  const homeHref = href(home);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed home address is the trigger
  useEffect(() => nav.refresh(), [nav, homeHref]);
  useEffect(() => {
    // The navigation's own listener ran first: it has saved the old page's scroll and starts the new page's.
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return resolve(hash);
}
