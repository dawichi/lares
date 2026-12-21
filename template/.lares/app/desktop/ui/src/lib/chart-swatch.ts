/**
 * The colour swatch of a chart tooltip label (spec/ui.md, Charts). A multi-series chart, such as layered lines each
 * coloured by a constant (`color: { datum: "Experience" }`), shows one tooltip row per series, labelled with the
 * series' name. When that label is a value of the chart's own colour scale, the row gets a small swatch in exactly
 * the colour the chart paints that series with. Nothing is guessed:
 * - only a top-level Vega scale of type `ordinal` that a mark uses for `fill` or `stroke` is a colour scale, so the
 *   axes (`band`, `point`), `shape`, `size` and every quantitative scale are never read;
 * - the colour is whatever the live scale returns for a value of its own domain (`view.scale(name)`), so it follows
 *   the current theme, and the scale is only asked about values it already holds: its domain is never extended;
 * - a label that matches nothing, or matches scales that disagree and the hovered mark doesn't settle it, gets no
 *   swatch;
 * - only a plain colour (hex, a colour function or a keyword) is ever applied as a style.
 *
 * Pure, so it is unit-tested against real Vega scales (test/chart-swatch.test.ts).
 */

/** Domains larger than this are not read (a tooltip is for a handful of series). */
const MAX_DOMAIN = 500;
/** The longest label a tooltip shows whole: lib/chart-tooltip.ts `MAX_FIELD`, which a test keeps in step. */
export const MAX_LABEL = 40;
const MAX_COLOR = 80;
const NOT_PAINTED = new Set(["transparent", "none", "currentcolor", "inherit", "initial", "unset", "revert"]);
const COLOR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([0-9a-z\s.,%+\-/]*\)$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text a colour value can be applied as, or null: a hex colour, a colour function or a colour keyword only. */
export function safeColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const color = value.trim();
  if (color === "" || color.length > MAX_COLOR || NOT_PAINTED.has(color.toLowerCase())) return null;
  if (
    /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ||
    /^[a-z]+$/i.test(color) ||
    COLOR_FUNCTION.test(color)
  )
    return color;
  return null;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The names of the top-level `ordinal` scales that marks of a compiled Vega spec use for `fill` or `stroke`. */
export function colorScaleNames(compiled: unknown): string[] {
  if (!isObject(compiled)) return [];
  const ordinal = new Set<string>();
  const scales = compiled["scales"];
  if (Array.isArray(scales)) {
    for (const scale of scales) {
      if (isObject(scale) && scale["type"] === "ordinal" && typeof scale["name"] === "string")
        ordinal.add(scale["name"]);
    }
  }
  const used = new Set<string>();
  const visit = (marks: unknown, depth: number): void => {
    if (!Array.isArray(marks) || depth > 16) return;
    for (const mark of marks) {
      if (!isObject(mark)) continue;
      const encode = mark["encode"];
      if (isObject(encode)) {
        for (const set of Object.values(encode)) {
          if (!isObject(set)) continue;
          for (const channel of ["fill", "stroke"]) {
            const rules = set[channel];
            for (const rule of Array.isArray(rules) ? rules : [rules]) {
              const scale = isObject(rule) ? rule["scale"] : undefined;
              if (typeof scale === "string" && ordinal.has(scale)) used.add(scale);
            }
          }
        }
      }
      // A group with scales of its own may shadow a name, and `view.scale` only reaches the top level.
      if (!Array.isArray(mark["scales"])) visit(mark["marks"], depth + 1);
    }
  };
  visit(compiled["marks"], 0);
  return [...used];
}

/** One value of a colour scale's domain, as the label a tooltip row would show, and the colour it is painted with. */
export interface ColorEntry {
  readonly label: string;
  readonly color: string | null;
}

/**
 * The entries of every named scale that is a live ordinal scale (`lookup` is `view.scale`, which throws for an
 * unknown name). Dates, objects, empty and over-long values are left out: they could only be matched by guessing.
 */
export function colorEntries(names: readonly string[], lookup: (name: string) => unknown): ColorEntry[] {
  const entries: ColorEntry[] = [];
  for (const name of names) {
    let scale: unknown;
    try {
      scale = lookup(name);
    } catch {
      continue;
    }
    const live = scale as { type?: unknown; domain?: unknown } | null;
    if (typeof scale !== "function" || live?.type !== "ordinal" || typeof live.domain !== "function") continue;
    const domain: unknown = live.domain();
    if (!Array.isArray(domain) || domain.length > MAX_DOMAIN) continue;
    for (const value of domain) {
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue;
      const label = String(value).replace(/\s+/g, " ").trim();
      if (label === "" || label.length > MAX_LABEL) continue;
      // Only values the scale already holds are passed to it, so it can't add one to its domain.
      entries.push({ label, color: safeColor((scale as (v: unknown) => unknown)(value)) });
    }
  }
  return entries;
}

/**
 * The swatch colour of each tooltip label, or null. A label gets a colour when the entries that carry its text agree
 * on one; when they disagree (independent scales of a layered chart), the colour the hovered mark is painted with
 * (`item.fill` or `item.stroke`) settles it if it is one of them.
 */
export function swatchColors(
  labels: readonly string[],
  entries: readonly ColorEntry[],
  item: object | null,
): (string | null)[] {
  const painted = isObject(item)
    ? [item["fill"], item["stroke"]].filter((c): c is string => typeof c === "string")
    : [];
  return labels.map((label) => {
    if (label === "") return null;
    const found = entries.filter((entry) => entry.label === label);
    const unique = (list: readonly ColorEntry[]): string | null => {
      const first = list[0]?.color;
      return first !== undefined && first !== null && list.every((e) => e.color !== null && same(e.color, first))
        ? first
        : null;
    };
    const agreed = unique(found);
    if (agreed !== null || found.length === 0) return agreed;
    return unique(found.filter((e) => e.color !== null && painted.some((p) => same(p, e.color ?? ""))));
  });
}
