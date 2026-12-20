/**
 * Find on this page, for the desktop app (a webview has no find bar of its own) and for the "Find on this page"
 * command. It reads the page's text and returns DOM `Range`s: it never changes the page, so React's own DOM stays as
 * React left it. Matches are shown with the CSS Custom Highlight API (`::highlight()`), not by wrapping text in
 * elements. The text rules (`foldText`, `findInText`, `stepIndex`) are pure (test/dashboard-search.test.ts); the
 * page scan is the only part that reads the DOM.
 */

export interface Span {
  readonly start: number;
  readonly end: number;
}

interface Folded {
  readonly text: string;
  /** `origin[i]` is where folded character `i` starts in the source; the last entry is the source's length. */
  readonly origin: readonly number[];
}

/**
 * Lowercase, without accents, with each run of white space as one space, and where every folded character came from
 * in the source, so a match can be mapped back to the exact text on the page.
 */
export function foldText(source: string): Folded {
  let text = "";
  const origin: number[] = [];
  let at = 0;
  for (const char of source) {
    const folded = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ");
    if (folded === " " && text.endsWith(" ")) {
      at += char.length;
      continue;
    }
    for (let i = 0; i < folded.length; i++) origin.push(at);
    text += folded;
    at += char.length;
  }
  origin.push(source.length);
  return { text, origin };
}

/** Every match of `query` in `source`, as source offsets, in order and without overlap. Case and accents do not matter. */
export function findInText(source: string, query: string, limit = Number.POSITIVE_INFINITY): Span[] {
  const needle = foldText(query).text.trim();
  if (needle === "") return [];
  const { text, origin } = foldText(source);
  const spans: Span[] = [];
  let from = 0;
  while (spans.length < limit) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    spans.push({ start: origin[at] ?? 0, end: origin[at + needle.length] ?? source.length });
    from = at + needle.length;
  }
  return spans;
}

/** The match after (1) or before (-1) `current`, wrapping around. `-1` when there is none. */
export function stepIndex(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return direction === 1 ? 0 : total - 1;
  return (current + direction + total) % total;
}

/** The "3 of 12" text of the match counter. */
export function matchSummary(query: string, index: number, total: number, truncated: boolean): string {
  if (query.trim() === "") return "";
  if (total === 0) return "No matches";
  return `${index + 1} of ${total.toLocaleString("en")}${truncated ? "+" : ""}`;
}

/** Text that is not content a reader sees: scripts, form controls whose value is not text nodes, and the like. */
const SKIPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "OPTION",
  "TITLE",
]);
/** A subtree the finder never reads: its own bar and the global search. */
const SKIPPED = "[data-find-skip]";

export interface PageScan {
  readonly ranges: Range[];
  /** True when the match limit stopped the scan: there are more than `ranges.length`. */
  readonly truncated: boolean;
}

/** True when the element or an ancestor up to `root` takes its content out of the page, so none of it is drawn. */
function removed(element: Element, root: Element, memo: Map<Element, boolean>): boolean {
  const known = memo.get(element);
  if (known !== undefined) return known;
  let result: boolean;
  if (SKIPPED_TAGS.has(element.tagName) || element.matches(SKIPPED) || element.classList.contains("sr-only")) {
    result = true;
  } else if (element.parentElement?.matches("details:not([open])") === true && element.tagName !== "SUMMARY") {
    // A closed disclosure draws only its summary.
    result = true;
  } else {
    const style = window.getComputedStyle(element);
    result = style.display === "none" || style.getPropertyValue("content-visibility") === "hidden";
  }
  if (!result && element !== root && element.parentElement !== null)
    result = removed(element.parentElement, root, memo);
  memo.set(element, result);
  return result;
}

/** `visibility` is inherited and a child can undo it, so it is read on the element that holds the text. */
function drawn(element: Element, root: Element, memo: Map<Element, boolean>): boolean {
  if (removed(element, root, memo)) return false;
  const { visibility } = window.getComputedStyle(element);
  return visibility !== "hidden" && visibility !== "collapse";
}

/**
 * Every match of `query` in the text the reader can see inside `root`, as ranges, in page order. A match is inside one
 * text node: it does not span an element boundary (a word split by bold type is not found). Only what is in the page
 * is read, so rows a table has not rendered are not searched.
 */
export function scanPage(root: Element, query: string, limit: number): PageScan {
  const ranges: Range[] = [];
  if (foldText(query).text.trim() === "") return { ranges, truncated: false };
  const memo = new Map<Element, boolean>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let truncated = false;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    if (text.trim() === "") continue;
    const parent = node.parentElement;
    if (parent === null || !drawn(parent, root, memo)) continue;
    for (const span of findInText(text, query)) {
      if (ranges.length >= limit) {
        truncated = true;
        break;
      }
      const range = document.createRange();
      range.setStart(node, span.start);
      range.setEnd(node, span.end);
      ranges.push(range);
    }
    if (truncated) break;
  }
  return { ranges, truncated };
}
