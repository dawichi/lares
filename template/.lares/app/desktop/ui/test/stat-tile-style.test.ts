/**
 * The look of stat tiles (styles.css, "Stat tiles"): the tone tints and labels are AA in both themes, and the grid
 * has the columns the spec promises at every container width. Both read the stylesheet itself, so a change to a
 * token, a share or a breakpoint can't skip the check.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "../src/styles.css"), "utf8");

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  return css.slice(start, css.indexOf("}", start));
}
const tokens = (selector: string): Record<string, string> =>
  Object.fromEntries([...block(selector).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (c: number[]) =>
  0.2126 * channel(c[0] ?? 0) + 0.7152 * channel(c[1] ?? 0) + 0.0722 * channel(c[2] ?? 0);
const ratio = (a: number[], b: number[]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
// color-mix(in srgb, tone share%, base): a straight mix of the sRGB channels.
const mix = (tone: number[], base: number[], share: number) =>
  tone.map((t, i) => t * share + (base[i] ?? 0) * (1 - share));

const share = (name: string) => {
  const m = new RegExp(`--${name}:\\s*(\\d+)%`).exec(block("[data-stat-tile]"));
  if (m === null) throw new Error(`no --${name}`);
  return Number(m[1]) / 100;
};

describe("stat tile tones", () => {
  const tint = share("stat-tint");
  const ink = share("stat-ink");
  test("the tint is subtle and the label is mixed towards the tone", () => {
    expect(tint).toBeGreaterThan(0);
    expect(tint).toBeLessThanOrEqual(0.15);
    expect(ink).toBeGreaterThan(0);
    expect(ink).toBeLessThan(1);
  });

  describe.each([
    ["light", tokens(":root")],
    ["dark", tokens(':root[data-theme="dark"]')],
  ])("%s theme", (_name, theme) => {
    const card = rgb(theme["card"] ?? "#000000");
    const foreground = rgb(theme["foreground"] ?? "#000000");
    const hues: [string, string | undefined][] = [
      ...[1, 2, 3, 4, 5, 6].map((n): [string, string | undefined] => [`chart-${n}`, theme[`chart-${n}`]]),
      ["muted", theme["muted-foreground"]],
    ];
    test.each(hues)("%s: the label and the value are AA on the tinted tile", (tone, hex) => {
      expect(hex).toBeDefined();
      const hue = rgb(hex ?? "#000000");
      const background = mix(hue, card, tint);
      expect(ratio(mix(hue, foreground, ink), background)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(foreground, background)).toBeGreaterThanOrEqual(4.5);
      // The tone is shown by the tint and the label, never only by colour: the label is still its own text.
      expect(tone).toMatch(/^(chart-[1-6]|muted)$/);
    });
    test("a tile without a tone keeps the muted label on the card", () => {
      expect(ratio(rgb(theme["muted-foreground"] ?? "#000000"), card)).toBeGreaterThanOrEqual(4.5);
    });
  });

  test("every tone maps to its own colour token", () => {
    for (const n of [1, 2, 3, 4, 5, 6])
      expect(css).toContain(`[data-stat-tone="chart-${n}"] {\n    --stat-hue: var(--chart-${n});`);
    expect(css).toContain('[data-stat-tone="muted"] {\n    --stat-hue: var(--muted-foreground);');
  });
});

/** The columns of the grid at a container width, read from the stylesheet's own container rules (cascade order). */
function columns(count: number, widthRem: number, inCard = false): number {
  const rules = [
    ...css.matchAll(
      /@container lares-stat \(min-width: ([\d.]+)rem\) \{\s*([^{]+)\{\s*grid-template-columns: repeat\((\d), minmax/g,
    ),
  ];
  let result = 1;
  for (const [, min, selector, repeat] of rules) {
    if (!inCard && selector?.includes("[data-page-card-stat]")) continue;
    const counts = [...(selector ?? "").matchAll(/data-stat-count="(\d)"/g)].map((m) => Number(m[1]));
    const negated = /:not\(\[data-stat-count="(\d)"\]\)/.exec(selector ?? "");
    const matches = negated !== null ? count !== Number(negated[1]) : counts.includes(count);
    if (matches && widthRem >= Number(min)) result = Number(repeat);
  }
  return result;
}

describe("stat tile grid", () => {
  test("a grouped card fits three tiles across sooner than a standalone view", () => {
    expect([25.9, 26, 33.9].map((w) => columns(6, w, true))).toEqual([2, 3, 3]);
  });

  test("six tiles are three by two when three fit, then two across, then one", () => {
    expect([60, 44, 34].map((w) => columns(6, w))).toEqual([3, 3, 3]);
    expect([33.9, 25, 20].map((w) => columns(6, w))).toEqual([2, 2, 2]);
    expect([19.9, 12].map((w) => columns(6, w))).toEqual([1, 1]);
  });

  test("four, five, seven and eight tiles go four across when wide, shrink to two and then one", () => {
    for (const n of [4, 5, 7, 8]) {
      expect([80, 44].map((w) => columns(n, w))).toEqual([4, 4]);
      expect([43.9, 34, 20].map((w) => columns(n, w))).toEqual([2, 2, 2]);
      expect(columns(n, 19.9)).toBe(1);
    }
  });

  test("one, two and three tiles use as many columns as they have, as far as the room allows", () => {
    expect([80, 12].map((w) => columns(1, w))).toEqual([1, 1]);
    expect([80, 20, 19.9].map((w) => columns(2, w))).toEqual([2, 2, 1]);
    expect([80, 30, 29.9, 20, 19.9].map((w) => columns(3, w))).toEqual([3, 3, 2, 2, 1]);
  });

  test("the grid follows its own container, not the window", () => {
    expect(css).toContain("container: lares-stat / inline-size;");
    const stat = css.slice(css.indexOf("Stat tiles (views/ViewKinds.tsx"));
    expect(stat).not.toMatch(/@media \(min-width/);
  });

  test("a value shrinks to its tile and wraps instead of overflowing", () => {
    expect(css).toContain("font-size: clamp(0.875rem, calc(100cqi / (var(--stat-chars, 8) * 0.62)), 1.5rem);");
    expect(block("[data-stat-value]")).toContain("overflow-wrap: anywhere;");
    expect(block("[data-stat-value]")).toContain("font-variant-numeric: tabular-nums;");
    expect(block("[data-stat-tile]")).toContain("min-width: 0;");
  });
});
