/**
 * On a narrow window the navigation is a panel over the page: choosing a page closes it (issue 22), and a button
 * that only shows or hides a group's pages doesn't. Fictional markup only.
 */
import { describe, expect, test } from "bun:test";
import { opensPage } from "../src/components/ui/sidebar.tsx";

/** What a click reports as its target: an element that knows whether a link contains it. */
const target = (inside: Record<string, boolean>) => ({
  closest: (selector: string) => (inside[selector] === true ? {} : null),
});

describe("opensPage", () => {
  test("a link to a page closes the panel, also when the click is on its icon or label", () => {
    expect(opensPage(target({ "a[href]": true }) as unknown as EventTarget)).toBe(true);
  });

  test("a button that only opens or closes a group keeps the panel open", () => {
    expect(opensPage(target({}) as unknown as EventTarget)).toBe(false);
  });

  test("a click with no element (the panel's own padding, a text node) keeps it open", () => {
    expect(opensPage(null)).toBe(false);
    expect(opensPage({} as EventTarget)).toBe(false);
  });
});
