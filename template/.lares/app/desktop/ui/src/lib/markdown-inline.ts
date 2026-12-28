/**
 * The inline structure of the safe Markdown subset (markdown.tsx renders it): `code`, **strong**, *em* / _em_,
 * ~~strike~~, [text](target), <https://…> and bare https://… URLs. Pure and total, so it is unit-tested without React
 * (test/markdown-inline.test.ts).
 *
 * - Marks nest: a link, code or another mark can sit inside strong, emphasis or strike, and a link's words can hold
 *   marks. Code spans, URLs and link targets are atoms: no mark opens or closes inside one, so a `~~` in a URL or an
 *   `_` in a path is only text.
 * - A mark opens before a non-space and closes after a non-space (`~~ a ~~` is text). `_` also needs a word
 *   boundary, so `snake_case_name` stays whole. Strike is exactly two tildes on each side: a single `~`, three or
 *   more, and a `~~` with no closing one are text, as typed.
 * - Nesting is bounded: at most `MAX_INLINE_DEPTH` marks deep (a link's words count as one level), and a text with
 *   more than `MAX_MARKS` delimiters keeps them as text. Deeper marks stay as typed, so the work is bounded by the
 *   length of the text.
 * - A link target or a bare URL may hold balanced parentheses (`[a](notes_(v2).md)`, `https://example.com/Rust_(book)`):
 *   the closing parenthesis is the one that matches none inside. An unmatched `)` ends a bare URL, so `(see
 *   https://example.com/a)` keeps its own. A target with an unmatched `(` ends at its first `)`, as it always did.
 * - Inside a link's own words no other link or URL is drawn (an anchor never holds an anchor), and with `links:
 *   false` (a cell inside a button) a link is its words and a URL its text.
 */
import { externalLink } from "@lares/core";

export type Inline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "strong" | "em" | "del"; readonly children: readonly Inline[] }
  | { readonly kind: "link"; readonly text: string; readonly target: string; readonly children: readonly Inline[] }
  | { readonly kind: "url"; readonly url: string };

/** How many marks (and link texts) may nest; one level deeper stays as typed. */
export const MAX_INLINE_DEPTH = 4;
/** More delimiters than this in one text are left as typed, so matching cannot grow with a hostile input. */
export const MAX_MARKS = 256;

type Mark = "**" | "*" | "_" | "~~";

type Atom =
  | { readonly k: "code"; readonly text: string }
  | { readonly k: "url"; readonly url: string }
  | { readonly k: "link"; readonly text: string; readonly target: string };

type Item =
  | { readonly t: "text"; readonly v: string }
  | { readonly t: "mark"; readonly v: Mark; readonly open: boolean; readonly close: boolean }
  | { readonly t: "atom"; readonly atom: Atom };

/**
 * `code`, `<https://…>`, a bare URL and the start of `[text](target)`: the pieces no mark reaches into. A bare URL
 * is cut at an unmatched parenthesis (`cutParens`), and a link's target is read up to its closing parenthesis
 * (`targetEnd`), because a regular expression cannot balance them.
 */
const ATOM = /`([^`]+)`|<(https:\/\/[^\s<>]+)>|(https:\/\/[^\s<>[\]`]+)|\[([^\]]+)\]\(/g;

/** A bare URL ends before whitespace or brackets; trailing sentence punctuation and closing marks are not part of it. */
const BARE_URL_END = /[.,;:!?'"]+$/;

/**
 * A bare URL up to the first parenthesis that has no partner: an unmatched `)` ends it (the URL sat inside
 * parentheses) and so does an unmatched `(`, with what follows it left as text.
 */
function cutParens(url: string): string {
  const opened: number[] = [];
  for (let i = 0; i < url.length; i++) {
    const ch = url[i];
    if (ch === "(") opened.push(i);
    else if (ch === ")") {
      if (opened.length === 0) return url.slice(0, i);
      opened.pop();
    }
  }
  return opened.length > 0 ? url.slice(0, opened[0]) : url;
}

/**
 * Where the target that starts at `from` ends: the `)` that closes the link, or -1 when it has none. A target is
 * the characters up to the first space; parentheses inside it must balance. When a `(` is never closed, the first
 * `)` ends the target. An empty target is no link.
 */
function targetEnd(text: string, from: number): number {
  const stop = /[\s()]/g;
  stop.lastIndex = from;
  let depth = 0;
  let first = -1;
  for (let m = stop.exec(text); m !== null; m = stop.exec(text)) {
    if (m[0] === "(") depth++;
    else if (m[0] === ")") {
      if (depth === 0) return m.index > from ? m.index : -1;
      if (first < 0) first = m.index;
      depth--;
    } else break;
  }
  return first;
}

const SPACE = /\s/;
const WORD = /[\p{L}\p{N}]/u;

function marksFor(ch: string, length: number, open: boolean, close: boolean): Mark[] {
  if (ch === "~") return length === 2 ? ["~~"] : [];
  if (ch === "_") return length === 1 ? ["_"] : [];
  if (length === 1) return ["*"];
  if (length === 2) return ["**"];
  // `***text***`: the order that nests, em outside strong, whichever side the run is on.
  if (length === 3) return close && !open ? ["**", "*"] : ["*", "**"];
  return [];
}

/** The plain stretch `text[from, to)` as text and marks; the characters around a run decide what it may do. */
function scan(text: string, from: number, to: number, items: Item[]): void {
  let start = from;
  for (let i = from; i < to; ) {
    const ch = text[i] ?? "";
    if (ch !== "*" && ch !== "_" && ch !== "~") {
      i++;
      continue;
    }
    let j = i;
    while (j < to && text[j] === ch) j++;
    const before = i > 0 ? text[i - 1] : undefined;
    const after = j < text.length ? text[j] : undefined;
    let open = after !== undefined && !SPACE.test(after);
    let close = before !== undefined && !SPACE.test(before);
    if (ch === "_") {
      open &&= before === undefined || !WORD.test(before);
      close &&= after === undefined || !WORD.test(after);
    }
    const marks = marksFor(ch, j - i, open, close);
    if (marks.length === 0) {
      i = j;
      continue;
    }
    if (i > start) items.push({ t: "text", v: text.slice(start, i) });
    for (const v of marks) items.push({ t: "mark", v, open, close });
    start = j;
    i = j;
  }
  if (to > start) items.push({ t: "text", v: text.slice(start, to) });
}

function tokenize(text: string): Item[] {
  const items: Item[] = [];
  const pattern = new RegExp(ATOM.source, "g");
  const pending: Mark[] = [];
  let delimiters = 0;
  let last = 0;
  for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
    // A `[text](` whose target has no end is not a link: the text goes on from the next character.
    const close = m[4] === undefined ? 0 : targetEnd(text, m.index + m[0].length);
    if (close < 0) {
      pattern.lastIndex = m.index + 1;
      continue;
    }
    const start = items.length;
    scan(text, last, m.index, items);
    // Keep an unmatched suffix in a bare URL (for example a path ending in ~).
    for (let i = start; i < items.length; i++) {
      const item = items[i];
      if (item?.t !== "mark" || ++delimiters > MAX_MARKS) continue;
      const match = item.close ? pending.lastIndexOf(item.v) : -1;
      if (match >= 0) pending.length = match;
      else if (item.open) pending.push(item.v);
    }
    let end = m.index + m[0].length;
    if (m[1] !== undefined) items.push({ t: "atom", atom: { k: "code", text: m[1] } });
    else if (m[2] !== undefined) items.push({ t: "atom", atom: { k: "url", url: m[2] } });
    else if (m[3] !== undefined) {
      let url = cutParens(m[3]).replace(BARE_URL_END, "");
      if (delimiters <= MAX_MARKS) {
        let suffix = "";
        for (const mark of pending) {
          if (url.endsWith(mark + suffix)) suffix = mark + suffix;
        }
        url = url.slice(0, url.length - suffix.length);
      }
      // What the URL gives back (a closing mark, a full stop) is text again.
      end = m.index + url.length;
      pattern.lastIndex = end;
      items.push({ t: "atom", atom: { k: "url", url } });
    } else if (m[4] !== undefined) {
      end = close + 1;
      pattern.lastIndex = end;
      items.push({ t: "atom", atom: { k: "link", text: m[4], target: text.slice(m.index + m[0].length, close) } });
    }
    last = end;
  }
  scan(text, last, text.length, items);
  const marks = items.reduce((n, item) => n + (item.t === "mark" ? 1 : 0), 0);
  return marks > MAX_MARKS ? items.map((item): Item => (item.t === "mark" ? { t: "text", v: item.v } : item)) : items;
}

/**
 * Pairs each closing delimiter with the nearest opening one of the same mark before it: `pairs[i] = j` for an opener
 * at `i` closed at `j`. An opener left between the two (one that never closed) is text, so pairs never cross.
 */
function pair(items: readonly Item[]): ReadonlyMap<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  items.forEach((item, j) => {
    if (item.t !== "mark") return;
    if (item.close) {
      for (let k = open.length - 1; k >= 0; k--) {
        const opener = items[open[k] ?? -1];
        if (opener?.t === "mark" && opener.v === item.v) {
          pairs.set(open[k] ?? -1, j);
          open.length = k;
          return;
        }
      }
    }
    if (item.open) open.push(j);
  });
  return pairs;
}

function push(out: Inline[], node: Inline): void {
  const previous = out[out.length - 1];
  if (node.kind === "text") {
    if (node.text === "") return;
    if (previous?.kind === "text") {
      out[out.length - 1] = { kind: "text", text: previous.text + node.text };
      return;
    }
  }
  out.push(node);
}

const KIND = { "**": "strong", "*": "em", _: "em", "~~": "del" } as const;

function build(
  items: readonly Item[],
  pairs: ReadonlyMap<number, number>,
  range: readonly [number, number],
  depth: number,
  links: boolean,
): Inline[] {
  const out: Inline[] = [];
  for (let i = range[0]; i < range[1]; i++) {
    const item = items[i];
    if (item === undefined) continue;
    if (item.t === "text") {
      push(out, { kind: "text", text: item.v });
    } else if (item.t === "mark") {
      const end = depth < MAX_INLINE_DEPTH ? pairs.get(i) : undefined;
      if (end === undefined) {
        push(out, { kind: "text", text: item.v });
        continue;
      }
      push(out, { kind: KIND[item.v], children: build(items, pairs, [i + 1, end], depth + 1, links) });
      i = end;
    } else {
      const atom = item.atom;
      if (atom.k === "code") push(out, { kind: "code", text: atom.text });
      else if (atom.k === "url") push(out, links ? { kind: "url", url: atom.url } : { kind: "text", text: atom.url });
      else {
        // A link's words are inline content of their own, with no link inside them.
        const children = parseInline(atom.text, { links: false, depth: depth + 1 });
        if (links) push(out, { kind: "link", text: atom.text, target: atom.target, children });
        else for (const child of children) push(out, child);
      }
    }
  }
  return out;
}

export interface InlineOptions {
  /** Draw links and URLs (default). With `false` a link is its words and a URL its text. */
  readonly links?: boolean;
  /** How many marks deep this text already sits (internal: the words of a link). */
  readonly depth?: number;
}

/** The inline structure of one line or paragraph of text. */
export function parseInline(text: string, options: InlineOptions = {}): Inline[] {
  const items = tokenize(text);
  return build(items, pair(items), [0, items.length], options.depth ?? 0, options.links ?? true);
}

/**
 * What a reader sees of inline content, as plain text: marks and code keep their words, a link keeps its words
 * and, for an https address, the chip's short label after them; a bare address is its label. Used to measure a
 * table cell (markdown-table.ts).
 */
export function inlineText(nodes: readonly Inline[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.kind === "text" || node.kind === "code") out += node.text;
    else if (node.kind === "url") out += externalLink(node.url)?.label ?? node.url;
    else if (node.kind === "link") {
      const own = inlineText(node.children);
      const label = externalLink(node.target)?.label;
      out += label === undefined ? own : node.text === node.target || node.text === label ? label : `${own} ${label}`;
    } else out += inlineText(node.children);
  }
  return out;
}
