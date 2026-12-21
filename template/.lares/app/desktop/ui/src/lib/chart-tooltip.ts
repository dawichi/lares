/**
 * The tooltip of a chart (spec/ui.md, Charts). Vega calls a custom tooltip handler on `pointermove` (show) and
 * `mouseout` (hide) of the chart's SVG, and once with nulls from `view.finalize()`. The default handler writes a
 * native `title`, so this replaces it with a small themed element that:
 * - is built only from text nodes (`textContent`), never markup, so a vault value can't inject anything;
 * - is positioned with CSSOM properties (allowed under `style-src 'self'`), fixed, clamped to the viewport;
 * - is `pointer-events: none`, so it never steals the pointer from the chart (no flicker);
 * - listens for dismissal (Escape, scroll, window blur) only while it is visible, and removes everything on `destroy`;
 * - marks a label with a colour swatch when the chart tells it the label's series colour (lib/chart-swatch.ts).
 *
 * The pure parts (content, placement) are unit-tested without a DOM (test/chart-tooltip.test.ts).
 */

import { safeColor } from "./chart-swatch.ts";

/** The longest a value or a field name is shown, in characters. */
export const MAX_VALUE = 120;
export const MAX_FIELD = 40;
/** The most rows a tooltip lists; the rest are summarised as "… N more". */
export const MAX_ROWS = 12;
const MAX_ITEMS = 5;
/** Distance from the pointer, and minimum distance from the viewport's edge, in px. */
const GAP = 12;
const MARGIN = 8;

export interface TooltipRow {
  readonly field: string;
  readonly value: string;
}
export type TooltipContent =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "rows"; readonly rows: readonly TooltipRow[] };

function bounded(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  // Never cut a surrogate pair in half.
  const cut = /[\ud800-\udbff]/.test(flat.charAt(max - 1)) ? max - 1 : max;
  return `${flat.slice(0, cut)}…`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function scalar(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  if (Array.isArray(value)) {
    const shown = value.slice(0, MAX_ITEMS).map((v) => (Array.isArray(v) ? "[…]" : isObject(v) ? "{…}" : scalar(v)));
    return `[${shown.join(", ")}${value.length > MAX_ITEMS ? ", …" : ""}]`;
  }
  if (isObject(value)) return "{…}";
  if (typeof value === "string") return value.length > MAX_VALUE * 4 ? value.slice(0, MAX_VALUE * 4) : value;
  return String(value);
}

/**
 * What Vega's `item.tooltip` shows: an object becomes a field/value list, anything else one line of text. Null for
 * nothing to show (null, undefined, an empty string or object). The number `0` and `false` are values, not absence.
 */
export function tooltipContent(raw: unknown, limit = MAX_ROWS): TooltipContent | null {
  if (raw === null || raw === undefined) return null;
  if (isObject(raw)) {
    const keys = Object.keys(raw);
    if (keys.length === 0) return null;
    const rows = keys.slice(0, limit).map((key) => ({
      field: bounded(key, MAX_FIELD),
      value: bounded(scalar(raw[key]), MAX_VALUE),
    }));
    if (keys.length > limit) rows.push({ field: "…", value: `${keys.length - limit} more` });
    return { kind: "rows", rows };
  }
  const text = bounded(scalar(raw), MAX_VALUE);
  return text === "" ? null : { kind: "text", text };
}

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The top-left corner of a tooltip: beside the pointer, flipped when it would overflow, always inside the viewport. */
export function placeTooltip(pointer: Point, size: Size, viewport: Size): Point {
  const place = (at: number, extent: number, limit: number): number => {
    const start = at + GAP + extent > limit - MARGIN ? at - GAP - extent : at + GAP;
    return Math.round(Math.max(MARGIN, Math.min(start, limit - MARGIN - extent)));
  };
  return {
    x: place(pointer.x, size.width, viewport.width),
    y: place(pointer.y, size.height, viewport.height),
  };
}

/** The Vega tooltip handler's signature (vega-typings `TooltipHandler`), with the nulls `finalize()` passes. */
export type VegaTooltipHandler = (
  handler: unknown,
  event: MouseEvent | null,
  item: object | null,
  value: unknown,
) => void;

/** Vega's hide event; the show event is `pointermove`. */
const HIDE_EVENT = "mouseout";

/**
 * The swatch colour of each label (null for none), asked per tooltip and per hovered mark. A label that matches no
 * series of the chart must get null. Anything it throws only means no swatches.
 */
export type SwatchSource = (labels: readonly string[], item: object | null) => readonly (string | null)[];

/** The parts of the page the tooltip uses, so a test can supply a stand-in. */
export interface TooltipEnv {
  readonly document: Document;
  readonly window: Pick<Window, "addEventListener" | "removeEventListener" | "innerWidth" | "innerHeight">;
}

export interface ChartTooltip {
  readonly handler: VegaTooltipHandler;
  /** Hides the tooltip now. */
  readonly hide: () => void;
  /** Hides it and releases every listener and node. */
  readonly destroy: () => void;
}

/** A handler for charts that show no tooltip (thumbnails): it also keeps Vega from writing a native `title`. */
export const noTooltip: VegaTooltipHandler = () => {};

export function createChartTooltip(env: TooltipEnv = { document, window }, swatches?: SwatchSource): ChartTooltip {
  const { document: doc, window: win } = env;
  let node: HTMLElement | null = null;
  let shown = false;
  let destroyed = false;
  /** Escape hides the tooltip until the pointer leaves the mark, like the native one. */
  let dismissed = false;
  let key = "";
  let size: Size = { width: 0, height: 0 };

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    dismissed = true;
    hide();
  };
  const onDismiss = () => hide();
  const scrolling = { capture: true, passive: true } as const;

  function hide() {
    if (!shown) return;
    shown = false;
    key = "";
    node?.remove();
    win.removeEventListener("keydown", onKey);
    win.removeEventListener("blur", onDismiss);
    win.removeEventListener("scroll", onDismiss, scrolling);
  }

  /** One colour (or null) per row; the "… N more" summary row never has one. */
  function colorsOf(content: TooltipContent, item: object | null): (string | null)[] {
    if (content.kind !== "rows" || swatches === undefined) return [];
    try {
      const labels = content.rows.map((row) => (row.field === "…" ? "" : row.field));
      const colors = swatches(labels, item);
      return labels.map((label, i) => (label === "" ? null : (colors[i] ?? null)));
    } catch {
      return [];
    }
  }

  function build(content: TooltipContent, colors: readonly (string | null)[]): HTMLElement {
    if (node === null) {
      node = doc.createElement("div");
      node.setAttribute("role", "tooltip");
      node.setAttribute("data-chart-tooltip", "");
    }
    const children: HTMLElement[] = [];
    if (content.kind === "text") {
      const line = doc.createElement("div");
      line.textContent = content.text;
      children.push(line);
    } else {
      const list = doc.createElement("dl");
      // Once any label has a swatch, every label gets the same room for one, so the labels stay aligned.
      const aligned = colors.some((color) => safeColor(color) !== null);
      if (aligned) list.setAttribute("data-swatches", "");
      for (const [i, row] of content.rows.entries()) {
        const name = doc.createElement("dt");
        if (aligned) {
          // Whatever the source returns, only a plain colour is ever applied as a style.
          const color = safeColor(colors[i]);
          const swatch = doc.createElement("span");
          swatch.setAttribute("aria-hidden", "true");
          swatch.setAttribute(color === null ? "data-chart-swatch-gap" : "data-chart-swatch", "");
          if (color !== null) swatch.style.backgroundColor = color;
          const label = doc.createElement("span");
          label.textContent = row.field;
          name.append(swatch, label);
        } else {
          name.textContent = row.field;
        }
        const value = doc.createElement("dd");
        value.textContent = row.value;
        list.append(name, value);
      }
      children.push(list);
    }
    node.replaceChildren(...children);
    return node;
  }

  const handler: VegaTooltipHandler = (_handler, event, item, value) => {
    if (destroyed) return;
    if (
      event === null ||
      event.type === HIDE_EVENT ||
      !Number.isFinite(event.clientX) ||
      !Number.isFinite(event.clientY)
    ) {
      dismissed = false;
      hide();
      return;
    }
    if (dismissed) return;
    // Vega passes `null` for a falsy tooltip such as the number 0, so recover it from the item.
    const raw = value ?? (item as { tooltip?: unknown } | null)?.tooltip;
    const content = tooltipContent(raw);
    if (content === null) {
      hide();
      return;
    }
    const itemObject = typeof item === "object" ? item : null;
    const colors = colorsOf(content, itemObject);
    const next = JSON.stringify([content, colors]);
    if (!shown) {
      win.addEventListener("keydown", onKey);
      win.addEventListener("blur", onDismiss);
      win.addEventListener("scroll", onDismiss, scrolling);
    }
    if (!shown || next !== key) {
      // Rebuild and measure only when the content changes; moving along a mark just repositions.
      const element = build(content, colors);
      element.style.left = "0px";
      element.style.top = "0px";
      if (!shown) doc.body.append(element);
      // Wrapped fields can be taller than a short window. Keep complete rows and a count.
      if (content.kind === "rows") {
        let limit = Math.min(MAX_ROWS, content.rows.length);
        while (limit > 0 && element.scrollHeight > element.clientHeight) {
          limit = Math.max(0, Math.min(limit - 1, Math.floor((limit * element.clientHeight) / element.scrollHeight)));
          const shorter = tooltipContent(raw, limit);
          if (shorter) build(shorter, colorsOf(shorter, itemObject));
        }
      }
      const box = element.getBoundingClientRect();
      size = { width: box.width, height: box.height };
      key = next;
    }
    shown = true;
    if (node === null) return;
    const at = placeTooltip({ x: event.clientX, y: event.clientY }, size, {
      width: win.innerWidth,
      height: win.innerHeight,
    });
    node.style.left = `${at.x}px`;
    node.style.top = `${at.y}px`;
  };

  return {
    handler,
    hide,
    destroy() {
      destroyed = true;
      hide();
      node = null;
    },
  };
}
