import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fadeEdges } from "../src/lib/scroll-fade.ts";

describe("scroll fades", () => {
  test("an area that fits fades nowhere", () => {
    expect(fadeEdges({ offset: 0, size: 400, viewport: 400 })).toEqual({ start: false, end: false });
    expect(fadeEdges({ offset: 0, size: 400.5, viewport: 400 })).toEqual({ start: false, end: false });
  });
  test("at the start only the end fades", () => {
    expect(fadeEdges({ offset: 0, size: 1000, viewport: 400 })).toEqual({ start: false, end: true });
  });
  test("in the middle both edges fade", () => {
    expect(fadeEdges({ offset: 200, size: 1000, viewport: 400 })).toEqual({ start: true, end: true });
  });
  test("at the end only the start fades, with sub-pixel rounding tolerated", () => {
    expect(fadeEdges({ offset: 600, size: 1000, viewport: 400 })).toEqual({ start: true, end: false });
    expect(fadeEdges({ offset: 599.4, size: 1000, viewport: 400 })).toEqual({ start: true, end: false });
  });
  test("an overscroll offset reads as the start", () => {
    expect(fadeEdges({ offset: -30, size: 1000, viewport: 400 })).toEqual({ start: false, end: true });
  });
});

describe("the styles", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const ui = ["button", "dropdown-menu", "sidebar", "table", "input", "dialog", "sheet", "toast"].map((name) => ({
    name,
    source: readFileSync(new URL(`../src/components/ui/${name}.tsx`, import.meta.url), "utf8"),
  }));

  test("fades never take the pointer", () => {
    expect(/body::before,\s*body::after\s*{[^}]*pointer-events:\s*none/.test(css)).toBe(true);
  });
  test("motion is off with reduced motion: every transition sits inside the no-preference query", () => {
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) {[\s\S]*?\n}\n/g, "");
    expect(/\btransition\s*:/.test(outside)).toBe(false);
  });
  test("one global pointer rule covers links, buttons, menu items, tabs and options", () => {
    for (const selector of [
      "a[href]",
      "button",
      '[role="menuitem"]',
      '[role="tab"]',
      '[role="option"]',
      "summary",
      "select",
    ]) {
      expect(css.includes(selector)).toBe(true);
    }
  });
  test("text fields show the text cursor and disabled controls the arrow, after the pointer rule", () => {
    const pointer = css.indexOf("cursor: pointer");
    const text = css.indexOf("cursor: text");
    const disabled = css.indexOf("cursor: default");
    expect(pointer).toBeGreaterThan(-1);
    expect(text).toBeGreaterThan(pointer);
    expect(disabled).toBeGreaterThan(text);
  });
  test("no shared component forces an arrow on something clickable", () => {
    for (const { name, source } of ui) {
      // Only a disabled state may name the arrow.
      const rest = source.replace(/(?:data-\[disabled\]|disabled):cursor-default/g, "");
      expect({ name, forced: rest.includes("cursor-default") }).toEqual({ name, forced: false });
    }
  });
});
