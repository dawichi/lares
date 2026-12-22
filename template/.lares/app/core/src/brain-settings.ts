/**
 * Per-brain local settings (docs/operations/sidebar-settings.md): which built-in sidebar pages a brain hides, which
 * page it opens on and (desktop app) how far its window is zoomed, kept in the dashboard's own settings file on this
 * computer, outside the brain.
 *
 * The settings file is a flat map of short lowercase strings. Besides the fixed keys of `SETTINGS_ALLOW`, it may
 * hold three keys per brain, `b.<scope>.hide`, `b.<scope>.start` and `b.<scope>.zoom`, where `<scope>` is a 16-character lowercase
 * hexadecimal digest the dashboard derives from the brain's identity (never a path or a name). The shapes below
 * are the whole grammar; Rust (`desktop/vault-access/src/settings.rs`) and `lares serve` implement the same rules
 * and run the same cases (`fixtures/conformance/settings.json`). Pure: no I/O.
 */

import { SIDEBAR_PAGES } from "./sidebar.ts";

/** The built-in sidebar pages a brain can hide: the manifest's `dashboard.sidebar.hide` pages. Settings is never one of them. */
export const HIDEABLE_PAGES = SIDEBAR_PAGES;

export type HideablePage = (typeof HIDEABLE_PAGES)[number];

/**
 * The first segment of a startup route: the built-in pages that can be opened on, and (v0.5.1) `groups`, the page of
 * a workspace group (`groups/<slug>`). `groups` is not a sidebar page, so it can never be hidden.
 */
export const START_PAGES: readonly string[] = [...HIDEABLE_PAGES, "groups"];

/** The most characters of one route segment, and of a whole startup route. */
export const START_SEGMENT_MAX = 64;
export const START_ROUTE_MAX = 160;
const START_SEGMENTS_MAX = 3;
const SEGMENT = /^[a-z0-9_-]+$/;

/** The settings file's own limits (the same in Rust and `lares serve`): the dashboard keeps within them. */
export const SETTINGS_MAX_BYTES = 4096;
export const SETTINGS_MAX_ENTRIES = 32;

/** The text of an empty hide list: the brain shows every page, whatever the brain's own `dashboard.sidebar.hide` says. */
export const HIDE_NONE = "none";

/** The desktop window's zoom, in percent: 50 to 200 in steps of 10. 100 is the default and is never stored. */
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 200;
export const ZOOM_STEP = 10;
export const ZOOM_DEFAULT = 100;

export type BrainSetting = "hide" | "start" | "zoom";

const KEY = /^b\.([0-9a-f]{16})\.(hide|start|zoom)$/;
const ZOOM_TEXT = /^[1-9][0-9]{1,2}$/;

/** Whether a settings key has the shape of a per-brain key. */
export function isBrainKey(key: string): boolean {
  return key.startsWith("b.");
}

/** The scope and the setting of a per-brain key, or `null` for any other text. */
export function parseBrainKey(key: string): { readonly scope: string; readonly setting: BrainSetting } | null {
  const match = KEY.exec(key);
  return match === null ? null : { scope: match[1] as string, setting: match[2] as BrainSetting };
}

export function brainKey(scope: string, setting: BrainSetting): string {
  return `b.${scope}.${setting}`;
}

/** The hidden pages a stored value holds: `none` is an empty list; a bad value is `null`. */
export function parseHiddenPages(value: string): readonly HideablePage[] | null {
  if (value === HIDE_NONE) return [];
  const parts = value.split(",");
  const seen = new Set<string>();
  for (const part of parts) {
    if (!(HIDEABLE_PAGES as readonly string[]).includes(part) || seen.has(part)) return null;
    seen.add(part);
  }
  return parts as HideablePage[];
}

/** The stored text of a hide list: one canonical order, so equal lists are equal texts. */
export function formatHiddenPages(pages: readonly string[]): string {
  const chosen = HIDEABLE_PAGES.filter((page) => pages.includes(page));
  return chosen.length === 0 ? HIDE_NONE : chosen.join(",");
}

/** The zoom a stored value holds, in percent: a plain decimal from 50 to 200 in steps of 10. Anything else is `null`. */
export function parseZoom(value: string): number | null {
  if (!ZOOM_TEXT.test(value)) return null;
  const percent = Number(value);
  return percent >= ZOOM_MIN && percent <= ZOOM_MAX && (percent - ZOOM_MIN) % ZOOM_STEP === 0 ? percent : null;
}

/** The stored text of a zoom: the default is not stored, so equal zooms are equal texts and `100` never takes room. */
export function formatZoom(percent: number): string | null {
  return percent === ZOOM_DEFAULT ? null : String(percent);
}

/** Whether a stored startup route has an allowed shape (the dashboard still checks it against the brain). */
export function isStartRoute(value: string): boolean {
  if (value.length > START_ROUTE_MAX) return false;
  const parts = value.split("/");
  if (parts.length > START_SEGMENTS_MAX) return false;
  if (!START_PAGES.includes(parts[0] as string)) return false;
  return parts.every((part) => part.length <= START_SEGMENT_MAX && SEGMENT.test(part));
}

/** The one rule both settings channels apply to a per-brain entry: a known key shape and a value of its shape. */
export function isBrainSetting(key: string, value: unknown): boolean {
  const parsed = parseBrainKey(key);
  if (parsed === null || typeof value !== "string") return false;
  if (parsed.setting === "zoom") return parseZoom(value) !== null;
  return parsed.setting === "hide" ? parseHiddenPages(value) !== null : isStartRoute(value);
}
