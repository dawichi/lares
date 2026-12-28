/**
 * The pure rules behind a stat view's tiles (spec/views.md, v0.6.0): which format a tile gets, which tile is the
 * headline, which tone it takes, how long a value is allowed to be before it shrinks and how a `per-month` tile
 * states its range of months. The layout itself (how many columns fit) is CSS container queries in styles.css; this
 * module holds nothing that depends on the DOM.
 */
import {
  MAX_VIEW_BADGE,
  type PerMonthRange,
  STAT_TONES,
  type StatTile,
  type StatTone,
  type StatValue,
  type ValueFormat,
  type ViewRecord,
} from "@lares/core";

export { STAT_TONES, type StatTone };

/**
 * A tile's tone, or nothing for a tile without one. Core's view schema only lets the seven tones through; the check
 * stays because the tone becomes an attribute the stylesheet selects on.
 */
export function toneOf(tile: StatTile): StatTone | undefined {
  const tone: string | undefined = tile.tone;
  return STAT_TONES.find((t) => t === tone);
}

export const isHeadline = (tile: StatTile): boolean => tile.headline === true;

/** A view's badge: plain text, trimmed, cut at `MAX_VIEW_BADGE` characters; nothing when it is empty. */
export function badgeOf(view: Pick<ViewRecord, "badge">): string | undefined {
  const text = Array.from((view.badge ?? "").trim())
    .slice(0, MAX_VIEW_BADGE)
    .join("");
  return text === "" ? undefined : text;
}

/**
 * The index of the headline tile: the first tile that asks for it (core allows one; a second is shown as a plain
 * tile). -1 when there is none.
 */
export function headlineIndex(tiles: readonly Pick<StatValue, "tile">[]): number {
  return tiles.findIndex((t) => isHeadline(t.tile));
}

/**
 * The format and currency of a tile's value. An explicit `format` always wins. Without one, a count is an integer,
 * and a field's own format applies, except that an average, or a per-month figure, never inherits "integer": the
 * average of 4 and 5 is 4.5, and rounding it to 5 would be wrong. (A sum, a minimum, a maximum or the latest value
 * of an integer field is still an integer.)
 */
export function tileFormat(
  tile: StatTile,
  auto: { readonly format: ValueFormat; readonly currency?: string },
): { readonly format: ValueFormat; readonly currency: string } {
  const fractional = tile.aggregate === "average" || tile.aggregate === "per-month";
  const inferred: ValueFormat =
    tile.field === undefined
      ? fractional
        ? "number"
        : "integer"
      : tile.aggregate === "count"
        ? "integer"
        : fractional && auto.format === "integer"
          ? "number"
          : auto.format;
  return { format: tile.format ?? inferred, currency: tile.currency ?? auto.currency ?? "EUR" };
}

/**
 * How much room a value needs, from the length of its text: the headline steps down a size as it gets longer
 * (`xl` up to 8 characters, then `lg`, `md` and `sm`), so a long amount stays on one line next to the title.
 */
export type ValueScale = "xl" | "lg" | "md" | "sm";
export function valueScale(text: string): ValueScale {
  const n = text.length;
  return n <= 8 ? "xl" : n <= 11 ? "lg" : n <= 15 ? "md" : "sm";
}

/** How a `per-month` tile states the months its figure averages over. */
export interface RangeText {
  /** What is drawn under the value: `Oct 2026 – Dec 2026 · 3 months`, or `Dec 2026 · 1 month` for a single month. */
  readonly visible: string;
  /** What a screen reader and a tooltip say instead: the exact days, the months and the rows behind the figure. */
  readonly precise: string;
}

/**
 * The range of a `per-month` tile as text. `month` formats a `YYYY-MM`, `day` a `YYYY-MM-DD`, both in the user's date
 * format. The count is core's (calendar months, both ends included): it is shown, never recomputed here.
 */
export function rangeText(
  range: PerMonthRange,
  format: { readonly month: (month: string) => string; readonly day: (day: string) => string },
): RangeText {
  const months = `${range.months} ${range.months === 1 ? "month" : "months"}`;
  const first = format.month(range.firstMonth);
  const last = format.month(range.lastMonth);
  const span = range.firstMonth === range.lastMonth ? first : `${first} – ${last}`;
  const rows = `${range.rows} ${range.rows === 1 ? "row" : "rows"}`;
  return {
    visible: `${span} · ${months}`,
    precise: `Average per month over ${months}, from ${format.day(range.from)} to ${format.day(range.to)} (${rows})`,
  };
}
