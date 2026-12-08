/**
 * spec/ui.md, Colour: every text token meets WCAG AA (4.5:1) on every surface it is drawn on, in both themes,
 * including the tinted badge backgrounds (10% of the tone over a card). Reads the tokens from styles.css, so a
 * token change can't skip the check.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "../src/styles.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}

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
const mix = (tone: number[], base: number[], share: number) =>
  tone.map((t, i) => t * share + (base[i] ?? 0) * (1 - share));

const light = block(":root");
const dark = block(':root[data-theme="dark"]');

describe.each([
  ["light", light],
  ["dark", dark],
])("%s theme", (_, t) => {
  const c = (name: string) => {
    const value = t[name];
    if (value === undefined) throw new Error(`missing --${name}`);
    return rgb(value);
  };
  test("text tokens on every surface", () => {
    const failures: string[] = [];
    const surfaces = ["background", "card", "popover", "muted", "accent", "sidebar", "sidebar-accent"];
    for (const text of ["foreground", "muted-foreground", "primary", "destructive", "warning", "success"]) {
      for (const surface of surfaces) {
        const r = ratio(c(text), c(surface));
        if (r < 4.5) failures.push(`${text} on ${surface}: ${r.toFixed(2)}`);
      }
    }
    for (const surface of ["sidebar", "sidebar-accent"]) {
      const r = ratio(c("sidebar-foreground"), c(surface));
      if (r < 4.5) failures.push(`sidebar-foreground on ${surface}: ${r.toFixed(2)}`);
    }
    const onPrimary = ratio(c("primary-foreground"), c("primary"));
    if (onPrimary < 4.5) failures.push(`primary-foreground on primary: ${onPrimary.toFixed(2)}`);
    for (const tone of ["primary", "destructive", "warning", "success"]) {
      for (const base of ["card", "background"]) {
        const r = ratio(c(tone), mix(c(tone), c(base), 0.12));
        if (r < 4.5) failures.push(`${tone} on its 12% tint over ${base}: ${r.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  test("the system dark block matches the explicit dark block", () => {
    const start = css.indexOf(':root:not([data-theme="light"]) {');
    const body = css.slice(start, css.indexOf("}", start));
    const system = Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
    expect(system).toEqual(dark);
  });
});
