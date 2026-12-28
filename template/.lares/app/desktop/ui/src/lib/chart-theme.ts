/**
 * The global Vega-Lite theme for every view and thumbnail (spec/ui.md, Charts). Pure, so it is unit-tested
 * (test/chart-theme.test.ts); chart.tsx passes the design tokens and the container's width.
 *
 * On top of the view's own spec, without changing what it shows:
 * - the app's fonts and palette in both themes, tidy gridlines (quantitative axes only, faint, no domain or ticks);
 * - whole-number ticks when an axis counts (`aggregate: count`, or a field whose values are all integers);
 * - horizontal labels on a discrete x axis when they fit, angled and shortened when they don't;
 * - a maximum bar width (a fixed step on the discrete axis while the bars fit the container);
 * - one palette colour per category of a single-series bar chart, so a thumbnail is a recognizable mini version,
 *   unless the view sets a colour itself (palette tokens such as `primary` or `chart-2` resolve to the theme);
 * - no title on a category axis when it would only repeat the field's name;
 * - bars sorted by value when the view gives no order for a nominal axis;
 * - number formats: thousands separators, and the currency symbol for money (a `_eur`, `_usd` or `_gbp` field,
 *   or a unit such as "(EUR)" in the axis title).
 */
import type { ChartRow } from "@lares/core";

export interface ChartTokens {
  readonly foreground: string;
  readonly muted: string;
  readonly faint: string;
  readonly primary: string;
  readonly categorical: readonly string[];
  readonly sequential: readonly string[];
  readonly font: string;
}

export interface ThemeOptions {
  readonly tokens: ChartTokens;
  /** The container's width in px. */
  readonly width: number;
  readonly thumbnail?: boolean;
}

/** The widest a bar of a vertical bar chart gets, in px (thumbnails: 22). */
export const MAX_BAR = 48;
const MAX_THUMBNAIL_BAR = 22;
/** The height of a vertical bar chart whose view doesn't set one. */
export const BAR_HEIGHT = 240;
/** The step of a horizontal bar chart's y axis: bars at most 20 px thick. */
export const Y_STEP = 28;
export const THUMBNAIL_HEIGHT = 92;
const BAND_PADDING = 0.3;
/** Average width of a label character at 11 px (IBM Plex Sans). */
const CHAR_PX = 6.2;

type Json = Record<string, unknown>;

const CURRENCIES: Readonly<Record<string, string>> = { eur: "€", usd: "$", gbp: "£" };

/** The currency a money axis shows, from its field name or its title's unit; null for other numbers. */
export function currencyOf(channel: { field?: unknown; title?: unknown } | undefined): string | null {
  const field = typeof channel?.field === "string" ? channel.field : "";
  const fromField = /_(eur|usd|gbp)$/i.exec(field)?.[1];
  const fromTitle = typeof channel?.title === "string" ? /\((EUR|USD|GBP)\)/i.exec(channel.title)?.[1] : undefined;
  const code = (fromField ?? fromTitle)?.toLowerCase();
  return code === undefined ? null : (CURRENCIES[code] ?? null);
}

/** A palette token (`primary`, `chart-1` … `chart-6`) as its colour in the current theme; anything else unchanged. */
export function resolveToken(value: unknown, tokens: ChartTokens): unknown {
  if (value === "primary" || value === "foreground" || value === "muted") return tokens[value];
  const n = typeof value === "string" ? /^chart-([1-6])$/.exec(value)?.[1] : undefined;
  return n === undefined ? value : (tokens.categorical[Number(n) - 1] ?? value);
}
type Channel = Json & { field?: string; type?: string; aggregate?: string; axis?: Json | null };

const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);
const markType = (mark: unknown) => (typeof mark === "string" ? mark : isObject(mark) ? mark["type"] : undefined);
const discrete = (c: Channel | undefined) => c !== undefined && (c.type === "nominal" || c.type === "ordinal");

/** Distinct values of a field in the rows (as text). */
function distinct(rows: readonly ChartRow[], field: string | undefined): string[] {
  if (field === undefined) return [];
  return [...new Set(rows.map((r) => String(r[field] ?? "")))];
}

/** The distinct groups of a date field under a time unit, as short labels (`Dec`, `2026`). */
function timeGroups(rows: readonly ChartRow[], field: string | undefined, unit: string): string[] {
  const length = unit === "year" ? 4 : unit === "yearmonth" || unit === "month" ? 7 : 10;
  const keys = [...new Set(distinct(rows, field).map((v) => v.slice(0, length)))];
  // Labels of a month axis are month names (3 letters); a year is 4 digits.
  return keys.map((k) => (length === 7 ? k.slice(0, 3) : k));
}

/** The name of a time unit, written as a string (`yearmonth`) or as an object (`{ unit: "yearmonth", step: 2 }`). */
function timeUnitName(timeUnit: unknown): string | undefined {
  if (typeof timeUnit === "string") return timeUnit;
  const unit = isObject(timeUnit) ? timeUnit["unit"] : undefined;
  return typeof unit === "string" ? unit : undefined;
}

/** True when an axis shows counts, or a field whose every value is a whole number. */
export function countsWholeNumbers(channel: Channel | undefined, rows: readonly ChartRow[]): boolean {
  if (channel === undefined || channel.type !== "quantitative") return false;
  if (channel.aggregate === "count") return true;
  if (channel.aggregate !== undefined && channel.aggregate !== "sum" && channel.aggregate !== "max") return false;
  const field = channel.field;
  if (field === undefined || rows.length === 0) return false;
  return rows.every((r) => {
    const v = r[field];
    return typeof v === "number" ? Number.isInteger(v) : v === null || v === undefined;
  });
}

function withAxis(channel: Channel, axis: Json): Channel {
  if (channel.axis === null) return channel;
  return { ...channel, axis: { ...axis, ...(channel.axis ?? {}) } };
}

function config(o: ThemeOptions): Json {
  const t = o.tokens;
  const base: Json = {
    background: null,
    font: t.font,
    view: { stroke: null },
    padding: o.thumbnail === true ? 2 : 4,
    axis: {
      labelColor: t.muted,
      titleColor: t.muted,
      labelFont: t.font,
      titleFont: t.font,
      labelFontSize: 11,
      titleFontSize: 11,
      titleFontWeight: 500,
      titlePadding: 10,
      labelPadding: 6,
      domain: false,
      ticks: false,
      grid: false,
      gridColor: t.faint,
      gridWidth: 1,
    },
    axisQuantitative: { grid: true, tickCount: 5, labelOverlap: true },
    legend: { labelColor: t.muted, titleColor: t.foreground, labelFont: t.font, titleFont: t.font },
    title: { color: t.foreground, font: t.font, fontWeight: 600 },
    mark: { color: t.primary },
    text: { color: t.foreground },
    bar: { cornerRadiusEnd: 3, color: t.primary },
    line: { strokeWidth: 2 },
    point: { filled: true, size: 48 },
    scale: { bandPaddingInner: BAND_PADDING, bandPaddingOuter: 0.2 },
    range: { category: [...t.categorical], ordinal: [...t.sequential], ramp: [...t.sequential] },
  };
  if (o.thumbnail !== true) return base;
  return {
    ...base,
    axis: { ...(base["axis"] as Json), disable: true },
    legend: { disable: true },
    // Thicker lines and smaller points keep the shape readable at a small size.
    line: { strokeWidth: 2.5 },
    point: { filled: true, size: 24 },
    scale: { bandPaddingInner: 0.35, bandPaddingOuter: 0.15 },
  };
}

/** Resolve only colour constants. Field names and text values may themselves be token names. */
function themeColours(spec: Json, tokens: ChartTokens): Json {
  const result = { ...spec };
  const mark = spec["mark"];
  if (isObject(mark) && mark["color"] !== undefined)
    result["mark"] = { ...mark, color: resolveToken(mark["color"], tokens) };
  const encoding = spec["encoding"];
  if (isObject(encoding)) {
    const color = encoding["color"];
    if (isObject(color) && "value" in color)
      result["encoding"] = { ...encoding, color: { ...color, value: resolveToken(color["value"], tokens) } };
  }
  for (const key of ["layer", "concat", "hconcat", "vconcat"]) {
    const children = spec[key];
    if (Array.isArray(children))
      result[key] = children.map((child) => (isObject(child) ? themeColours(child, tokens) : child));
  }
  const child = spec["spec"];
  if (isObject(child) && ("facet" in spec || "repeat" in spec)) result["spec"] = themeColours(child, tokens);
  return result;
}

/** Follow predicate operators only. Field names, literal data and expression strings are opaque. */
function usesParameter(predicate: unknown): boolean {
  if (!isObject(predicate)) return false;
  if ("param" in predicate || "selection" in predicate) return true;
  if (usesParameter(predicate["not"]) || usesParameter(predicate["test"])) return true;
  return [predicate["and"], predicate["or"]].some((terms) => Array.isArray(terms) && terms.some(usesParameter));
}

function staticChannel(channel: unknown): unknown {
  if (Array.isArray(channel)) return channel.map(staticChannel);
  if (!isObject(channel) || !("condition" in channel)) return channel;
  const { condition, ...fallback } = channel;
  if (!Array.isArray(condition)) return usesParameter(condition) ? fallback : channel;
  const kept = condition.filter((entry) => !usesParameter(entry));
  return kept.length === 0 ? fallback : { ...fallback, condition: kept };
}

// Independent conjuncts still restrict the rows. A dependent OR or NOT cannot be split this way.
function staticFilters(predicate: unknown): unknown[] {
  if (!usesParameter(predicate)) return [predicate];
  if (isObject(predicate) && Array.isArray(predicate["and"])) return predicate["and"].flatMap(staticFilters);
  return [];
}

/**
 * A thumbnail is a small picture of the chart's shape, so it keeps only the marks that stay readable at its size: no
 * text-mark layers (value labels become specks), no point overlays or tooltips on a line, no nested titles and no
 * interaction parameters. A spec made only of text keeps its text. Pure: the view's own spec is never changed.
 */
export function simplifyThumbnail(spec: Readonly<Json>): Json {
  const out: Json = { ...spec };
  delete out["title"];
  delete out["params"];
  delete out["selection"];
  const mark = out["mark"];
  if (isObject(mark)) {
    const { point: _point, tooltip: _tooltip, ...rest } = mark;
    out["mark"] = rest;
  }
  const encoding = out["encoding"];
  if (isObject(encoding)) {
    const { tooltip: _tooltip, ...rest } = encoding;
    out["encoding"] = Object.fromEntries(Object.entries(rest).map(([key, channel]) => [key, staticChannel(channel)]));
  }
  const transforms = out["transform"];
  if (Array.isArray(transforms)) {
    out["transform"] = transforms.flatMap((step) =>
      isObject(step) && "filter" in step
        ? staticFilters(step["filter"]).map((filter) => ({ ...step, filter }))
        : [step],
    );
  }
  for (const key of ["layer", "concat", "hconcat", "vconcat"]) {
    const children = out[key];
    if (!Array.isArray(children)) continue;
    const kept = key === "layer" ? children.filter((c) => !(isObject(c) && markType(c["mark"]) === "text")) : children;
    out[key] = (kept.length > 0 ? kept : children).map((c) => (isObject(c) ? simplifyThumbnail(c) : c));
  }
  const child = out["spec"];
  if (isObject(child)) out["spec"] = simplifyThumbnail(child);
  return out;
}

/** The view's Vega-Lite spec with the theme, sizes and axis rules applied (data is attached later). */
export function themedSpec(chart: Readonly<Json>, rows: readonly ChartRow[], o: ThemeOptions): Json {
  const thumbnail = o.thumbnail === true;
  const { title: _title, ...rest } = chart;
  const spec: Json = thumbnail ? simplifyThumbnail(rest) : { ...chart };
  const encoding = isObject(spec["encoding"]) ? (spec["encoding"] as Record<string, Channel>) : undefined;
  const width: unknown = "container";
  let locale: string | null = null;
  let height: unknown = thumbnail ? THUMBNAIL_HEIGHT : undefined;
  if (encoding !== undefined) {
    const next: Record<string, Channel> = { ...encoding };
    let currency: string | null = null;
    const { x, y } = encoding;
    for (const name of ["x", "y"] as const) {
      const channel = next[name];
      if (channel !== undefined && countsWholeNumbers(channel, rows)) {
        next[name] = withAxis(channel, { tickMinStep: 1, format: ",d" });
      } else if (channel !== undefined && channel.type === "quantitative") {
        const symbol = currencyOf(channel);
        // A horizontal value axis gets fewer ticks on a narrow chart, so its labels never collide.
        const ticks = name === "x" ? { tickCount: Math.max(3, Math.min(6, Math.floor(o.width / 120))) } : {};
        next[name] = withAxis(channel, { format: symbol !== null ? "$,~f" : ",~f", ...ticks });
        if (symbol !== null) currency ??= symbol;
      }
      // A category axis: no title that only repeats the field's name, and bars by value unless an order is given.
      const current = next[name];
      if (current !== undefined && discrete(current)) {
        const title = current["title"];
        const redundant =
          !("title" in current) ||
          (typeof title === "string" && title.toLowerCase() === String(current.field ?? "").toLowerCase());
        const other = name === "x" ? next["y"] : next["x"];
        const sortable =
          markType(spec["mark"]) === "bar" &&
          current.type === "nominal" &&
          !("sort" in current) &&
          other?.type === "quantitative";
        next[name] = {
          ...current,
          ...(redundant ? { title: null } : {}),
          ...(sortable ? { sort: name === "x" ? "-y" : "-x" } : {}),
        };
      }
    }
    const bar = markType(spec["mark"]) === "bar";
    if (bar && discrete(x) && x !== undefined && !discrete(y)) {
      // A time unit groups dates (yearmonth: one bar per month): count and measure the groups, not the dates.
      const unit = timeUnitName(x["timeUnit"]);
      const values = unit === undefined ? distinct(rows, x.field) : timeGroups(rows, x.field, unit);
      // The chart keeps the container's width; each bar is capped instead of filling its band.
      const slot = o.width / Math.max(values.length, 1);
      const cap = thumbnail ? MAX_THUMBNAIL_BAR : MAX_BAR;
      if (slot * (1 - BAND_PADDING) > cap) {
        const mark = isObject(spec["mark"]) ? spec["mark"] : { type: "bar" };
        if (mark["width"] === undefined) spec["mark"] = { ...mark, width: cap };
      }
      const longest = Math.max(0, ...values.map((v) => v.length));
      const horizontal = longest * CHAR_PX <= slot - 4;
      next["x"] = withAxis(next["x"] ?? x, horizontal ? { labelAngle: 0 } : { labelAngle: -35, labelLimit: 96 });
      if (!thumbnail) height = BAR_HEIGHT;
    }
    if (bar && discrete(y) && y !== undefined && !discrete(x)) {
      if (!thumbnail) height = { step: Y_STEP };
      else if ((THUMBNAIL_HEIGHT / Math.max(distinct(rows, y.field).length, 1)) * 0.65 > MAX_THUMBNAIL_BAR * 0.7) {
        // A thumbnail with few rows keeps bars of a normal thickness instead of filling the box.
        const mark = isObject(spec["mark"]) ? spec["mark"] : { type: "bar" };
        if (mark["height"] === undefined) spec["mark"] = { ...mark, height: Math.round(MAX_THUMBNAIL_BAR * 0.7) };
      }
    }
    // One colour per category of a single-series bar chart, unless the view sets a colour itself. The colour groups
    // exactly as its axis does: a colour for each date would split a month's bar into one stacked bar per date, and
    // a mean or a count would be drawn as the sum of the parts.
    const category = discrete(x) ? x : discrete(y) ? y : undefined;
    const markColour = isObject(spec["mark"]) ? spec["mark"]["color"] : undefined;
    if (bar && next["color"] === undefined && markColour === undefined && category?.field !== undefined) {
      const timeUnit = category["timeUnit"];
      next["color"] = {
        field: category.field,
        type: "nominal",
        ...(timeUnit === undefined ? {} : { timeUnit }),
        legend: null,
      };
    }
    if (currency !== null) locale = currency;
    // Thumbnails show the marks only: a channel's own axis settings would bring its axis back.
    if (thumbnail)
      for (const name of ["x", "y"] as const) if (next[name] !== undefined) next[name] = { ...next[name], axis: null };
    spec["encoding"] = next;
  }
  if (spec["width"] === undefined || thumbnail) spec["width"] = width;
  if (height !== undefined && (spec["height"] === undefined || thumbnail)) spec["height"] = height;
  // A step width sets its own size; "container" fits the card.
  const stepWidth = isObject(spec["width"]);
  spec["autosize"] = stepWidth
    ? { type: "pad" }
    : thumbnail
      ? { type: "fit", contains: "padding" }
      : { type: "fit-x", contains: "padding" };
  spec["config"] = {
    ...config(o),
    // Money axes use `$` in their format; the locale says which symbol that is.
    locale: { number: { decimal: ".", thousands: ",", grouping: [3], currency: [locale ?? "", ""] } },
  };
  return themeColours(spec, o.tokens);
}
