import { describe, expect, test } from "bun:test";
import {
  activeIndex,
  buildOutline,
  type Candidate,
  cleanLabel,
  isLongPage,
  MAX_ITEMS,
  sameOutline,
  scrollTarget,
  showsOutline,
} from "../src/lib/page-outline.ts";

const block = (id: number, label: string, top: number, level: 1 | 2 | 3 = 1): Candidate => ({ id, label, level, top });

describe("outline labels", () => {
  test("collapse whitespace and line breaks", () => {
    expect(cleanLabel("  Cash \n  flow\t by   month ")).toBe("Cash flow by month");
  });
  test("an empty or missing text is empty", () => {
    expect(cleanLabel(undefined)).toBe("");
    expect(cleanLabel(null)).toBe("");
    expect(cleanLabel("  \n ")).toBe("");
  });
  test("a long text is cut with an ellipsis within the limit", () => {
    const label = cleanLabel("w".repeat(200), 20);
    expect(label.length).toBe(20);
    expect(label.endsWith("…")).toBe(true);
    expect(cleanLabel("short", 20)).toBe("short");
  });
});

describe("building the outline", () => {
  test("lists blocks in document order whatever order they were found in", () => {
    const items = buildOutline([block(0, "C", 900), block(1, "A", 100), block(2, "B", 400)]);
    expect(items.map((i) => i.label)).toEqual(["A", "B", "C"]);
  });
  test("drops blocks without a label", () => {
    expect(buildOutline([block(0, "", 10), block(1, "Kept", 20)]).map((i) => i.label)).toEqual(["Kept"]);
  });
  test("one block seen twice (a marked section and its own heading) is one line", () => {
    const items = buildOutline([block(0, "Costs", 300), block(1, "Costs", 304, 2), block(2, "Costs", 900)]);
    expect(items.map((i) => i.id)).toEqual([0, 2]);
  });
  test("two view cards with the same title on one row remain separate destinations", () => {
    const cards = [0, 1].map((id) => ({ ...block(id, "Costs", 300), viewBlock: true }));
    expect(buildOutline(cards)).toEqual(cards);
  });
  test("two different blocks with the same top are both kept, in the order found", () => {
    expect(buildOutline([block(0, "Summary", 50), block(1, "Overview", 50)]).map((i) => i.label)).toEqual([
      "Summary",
      "Overview",
    ]);
  });
  test("past the cap, the deepest blocks go first", () => {
    const many = Array.from({ length: MAX_ITEMS + 10 }, (_, i) => block(i, `Block ${i}`, i * 100, i % 2 === 0 ? 1 : 3));
    const items = buildOutline(many);
    expect(items.length).toBeLessThanOrEqual(MAX_ITEMS);
    expect(items.every((i) => i.level < 3)).toBe(true);
  });
  test("past the cap with only deep blocks, the first ones stay", () => {
    const many = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => block(i, `Deep ${i}`, i * 10, 3));
    const items = buildOutline(many);
    expect(items.length).toBe(MAX_ITEMS);
    expect(items[0]?.label).toBe("Deep 0");
  });
  test("a non-finite position is ignored", () => {
    expect(buildOutline([block(0, "Nowhere", Number.NaN), block(1, "Here", 1)]).map((i) => i.label)).toEqual(["Here"]);
  });
});

describe("when the outline shows", () => {
  test("needs three blocks and a long page", () => {
    expect(showsOutline(3, 3000, 800)).toBe(true);
    expect(showsOutline(2, 3000, 800)).toBe(false);
    expect(showsOutline(5, 900, 800)).toBe(false);
  });
  test("a page barely past the window is not long", () => {
    expect(isLongPage(1100, 800)).toBe(false);
    expect(isLongPage(1200, 800)).toBe(true);
    expect(isLongPage(5000, 0)).toBe(false);
  });
});

describe("the current block", () => {
  const tops = [-400, -120, 90, 600];
  test("is the last block whose top passed the line", () => {
    expect(activeIndex(tops, 100, false)).toBe(2);
    expect(activeIndex(tops, 80, false)).toBe(1);
    expect(activeIndex(tops, 700, false)).toBe(3);
  });
  test("is the first block above the first one", () => {
    expect(activeIndex([300, 700, 1100], 100, false)).toBe(0);
  });
  test("is the last block at the bottom of the page", () => {
    expect(activeIndex(tops, 100, true)).toBe(3);
  });
  test("is none without blocks", () => {
    expect(activeIndex([], 100, false)).toBe(-1);
    expect(activeIndex([], 100, true)).toBe(-1);
  });
  test("ignores blocks that left the page (infinite top)", () => {
    expect(activeIndex([-50, Number.POSITIVE_INFINITY, 40], 100, false)).toBe(2);
  });
});

describe("jumping to a block", () => {
  test("lands the block below the offset", () => {
    expect(scrollTarget(500, 1000, 24, 5000)).toBe(1476);
  });
  test("never scrolls past the page or above its top", () => {
    expect(scrollTarget(100, 0, 200, 5000)).toBe(0);
    expect(scrollTarget(4900, 1000, 24, 3000)).toBe(3000);
    expect(scrollTarget(10, 0, 0, -5)).toBe(0);
  });
});

describe("telling whether a rescan changed anything", () => {
  const a = [block(0, "A", 10), block(1, "B", 20, 2)];
  test("same lines are the same outline, even when positions moved", () => {
    expect(sameOutline(a, [block(0, "A", 15), block(1, "B", 99, 2)])).toBe(true);
  });
  test("a label, a level, a handle or a length change is a different outline", () => {
    expect(sameOutline(a, [block(0, "A", 10), block(1, "C", 20, 2)])).toBe(false);
    expect(sameOutline(a, [block(0, "A", 10), block(1, "B", 20, 1)])).toBe(false);
    expect(sameOutline(a, [block(0, "A", 10), block(2, "B", 20, 2)])).toBe(false);
    expect(sameOutline(a, [block(0, "A", 10)])).toBe(false);
  });
});
