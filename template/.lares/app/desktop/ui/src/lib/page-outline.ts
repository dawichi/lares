/**
 * The page outline (spec/ui.md, Layout): which blocks of a long page the mini table of contents lists, and which
 * one is current. Pure of the browser: the component (components/PageOutline.tsx) reads the page and passes
 * plain candidates in, so the rules are unit-tested without a DOM.
 *
 * A block is something a reader would want to jump to: a heading, a view's title, a group of stats, a section a
 * view composition marks with `data-page-block`. A table row, a chart label or a card inside a grid of cards is
 * never one; the component leaves those out before they get here.
 */

/** The outline appears from this many blocks on. */
export const MIN_BLOCKS = 3;
/** Most lines the outline lists; past it the deepest blocks go first. */
export const MAX_ITEMS = 30;
/** A label is cut here (with an ellipsis); the line's full text stays in the accessible name. */
export const LABEL_LIMIT = 60;
/** A page counts as long when it is taller than this many viewports. */
export const LONG_PAGE_RATIO = 1.4;
/** Two candidates this close, with the same label, are one block seen twice (a section and its own heading). */
const SAME_BLOCK_DISTANCE = 12;

export type Level = 1 | 2 | 3;

export interface Candidate {
  /** The caller's handle for the element (an index into its own list). */
  readonly id: number;
  readonly label: string;
  /** 1 for a top-level block, 2 or 3 for one nested in it; drives the line's length. */
  readonly level: Level;
  /** Distance from the top of the document, in pixels. */
  readonly top: number;
  /** A view owns its heading. Separate cards can share a title and a grid row. */
  readonly viewBlock?: boolean;
}

export type OutlineItem = Candidate;

/** One line of text: whitespace (line breaks and tabs too) collapsed to single spaces, cut at the limit. */
export function cleanLabel(raw: string | null | undefined, limit = LABEL_LIMIT): string {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

/** The ordered lines of the outline: empty labels and repeated blocks dropped, document order, capped. */
export function buildOutline(candidates: readonly Candidate[], max = MAX_ITEMS): readonly OutlineItem[] {
  const sorted = candidates
    .filter((c) => c.label !== "" && Number.isFinite(c.top))
    .map((c, order) => ({ c, order }))
    .sort((a, b) => a.c.top - b.c.top || a.order - b.order)
    .map(({ c }) => c);
  const kept: Candidate[] = [];
  for (const candidate of sorted) {
    const repeated = kept.some(
      (k) =>
        !candidate.viewBlock &&
        !k.viewBlock &&
        k.label === candidate.label &&
        Math.abs(k.top - candidate.top) <= SAME_BLOCK_DISTANCE,
    );
    if (!repeated) kept.push(candidate);
  }
  if (kept.length <= max) return kept;
  const shallow = kept.filter((c) => c.level < 3);
  return (shallow.length >= MIN_BLOCKS ? shallow : kept).slice(0, max);
}

export function isLongPage(scrollHeight: number, viewportHeight: number): boolean {
  return viewportHeight > 0 && scrollHeight > viewportHeight * LONG_PAGE_RATIO;
}

/** True when the outline should show: enough blocks, on a page long enough to need one. */
export function showsOutline(count: number, scrollHeight: number, viewportHeight: number): boolean {
  return count >= MIN_BLOCKS && isLongPage(scrollHeight, viewportHeight);
}

/**
 * The current line: the last block whose top has passed `line` (a distance from the top of the viewport). At the
 * very top it is the first block, and at the very bottom the last, so a short final block can still be reached.
 * `tops` are viewport-relative tops in document order.
 */
export function activeIndex(tops: readonly number[], line: number, atBottom: boolean): number {
  if (tops.length === 0) return -1;
  if (atBottom) return tops.length - 1;
  let active = 0;
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i];
    if (top !== undefined && top <= line) active = i;
  }
  return active;
}

/** Where to scroll for a block: its top, less the room the page's own top bar and a little air take. */
export function scrollTarget(blockTop: number, scrollY: number, offset: number, maxScroll: number): number {
  return Math.min(Math.max(0, blockTop + scrollY - offset), Math.max(0, maxScroll));
}

/** True when two outlines list the same lines in the same order, so a rescan changes nothing on screen. */
export function sameOutline(a: readonly OutlineItem[], b: readonly OutlineItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, i) => {
    const other = b[i];
    return other !== undefined && item.id === other.id && item.label === other.label && item.level === other.level;
  });
}
