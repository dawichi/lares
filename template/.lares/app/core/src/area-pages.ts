/**
 * Approved area pages (v0.5.0). An area's status.md opts a tab into a page with `pages:`, a mapping from the tab
 * label to a file name under `areas/<area>/pages/` (`pages: { Budget: budget.md }`). The file is regular
 * Markdown: it needs no frontmatter, and if it has any, the usual note rules apply. Its body composes the tab:
 * text as written, and `lares-view` fences that place the tab's own views:
 *
 *     ```lares-view 2
 *     car-costs-by-month
 *     car-fuel-price
 *     ```
 *
 * Each line of a fence is the name of a view (the file name without `.view.yaml`), one or two per fence. The
 * optional number after `lares-view` is the columns: none (the area page's own grid: normal charts two by two, wide
 * charts, tables, numbers and boards on a row of their own), `2` (any two views side by side, a stat beside a table
 * included) or `1` (one view per row). A fence only reuses views already placed on the same tab of the same area: it
 * never adds, moves or hides a view. A view is shown once (its first place), and the views no fence names follow
 * after the text, in the tab's order (name order, or `view_order`). A fence that cannot be resolved shows nothing
 * and `lares doctor` warns about it.
 *
 * Layout (v0.6.0, opt-in): a `lares-columns` fence (optional widths `1:1`, the default, `1:2` or `2:1`) holds two
 * columns of ordinary Markdown split by a `:::` line outside fenced code. A column may hold `lares-view` fences and
 * `lares-card` fences, so the outer fence has more marks (four backticks around three). A `lares-card` fence names a stat view and
 * then a table view, one per line: one card headed by the stat, with the table as its second section. Columns do
 * not nest, and nothing else is read from them: no HTML, style or script is added. A card whose views are not a stat
 * and then a table shows the views it found as plain views, so the layout never loses a view.
 *
 * Fail closed: a page is read only through `readPageFile`, which applies the rules of context and search. A page
 * that is marked private or restricted (`withheld`), sits in a hidden folder (`visiblePath`), has frontmatter that
 * is invalid or never closed, or is not at `areas/<area>/pages/<file>.md` is never shown and never read for its
 * fences: the tab falls back to its usual layout and `lares doctor` gives one generic warning that names the tab
 * and nothing of the page. Pure.
 */
import { type AreaTab, areaTabs, PAGES_DIR, readPages, sameLabel } from "./area-tabs.ts";
import { visiblePath, withheld } from "./context.ts";
import { parseMarkdown } from "./frontmatter.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { VaultSnapshot } from "./snapshot.ts";
import { normalizeText } from "./text.ts";
import type { VaultPath } from "./vault-path.ts";
import type { ViewRecord } from "./views.ts";

/** The info word of the fence that places views. */
export const PAGE_VIEW_FENCE = "lares-view";
/** The most views one fence places. */
export const PAGE_VIEWS_PER_FENCE = 2;

const VIEW_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Where a page lives: exactly `areas/<area>/pages/<file>.md`, with the safe file name of `pages:`. */
const PAGE_PATH = /^areas\/[a-z0-9]+(?:-[a-z0-9]+)*\/pages\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.md$/;
/** A line that reads like the edge of a frontmatter block. */
const FRONTMATTER_EDGE = /^[ \t]*(?:---|\.\.\.)[ \t]*$/;

/** A page the dashboard may use: its body and the line of the file where the body starts. */
export type PageFile =
  | { readonly ok: true; readonly body: string; readonly bodyStartLine: number }
  | { readonly ok: false };

const REFUSED: PageFile = { ok: false };

/**
 * The only way to read an area page. It gives the body only when the file is where a page lives and may be shown:
 * not under a hidden folder (`visiblePath`: private, restricted, local-only, `AGENTS.md`, `CLAUDE.md`), not marked
 * private, restricted or non-standard by its frontmatter (`withheld`), and with frontmatter that is either absent or
 * a closed, valid mapping. Frontmatter that cannot be read (invalid YAML, never closed, not a mapping) refuses the
 * page, because its keys could be the privacy keys; so does a first line that looks like a frontmatter edge but is
 * not one (`--- `, or one after blank lines), because a reader that took it as frontmatter would withhold it.
 */
export function readPageFile(path: string, text: string): PageFile {
  if (!PAGE_PATH.test(path) || !visiblePath(path as VaultPath)) return REFUSED;
  const parsed = parseMarkdown(path as VaultPath, text);
  if (parsed.issues.length > 0) return REFUSED;
  if (parsed.frontmatter !== null) {
    return withheld(Object.entries(parsed.frontmatter))
      ? REFUSED
      : { ok: true, body: parsed.body, bodyStartLine: parsed.bodyStartLine };
  }
  const first = normalizeText(text)
    .split("\n")
    .find((line) => line.trim() !== "");
  if (first !== undefined && FRONTMATTER_EDGE.test(first)) return REFUSED;
  return { ok: true, body: parsed.body, bodyStartLine: parsed.bodyStartLine };
}

interface Fence {
  readonly char: string;
  readonly length: number;
  readonly info: string;
}

function openingFence(line: string): Fence | undefined {
  const match = FENCE_OPEN.exec(line);
  const marks = match?.[1];
  if (match === null || marks === undefined) return undefined;
  const info = (match[2] ?? "").trim();
  // A backtick fence's info cannot hold a backtick (that is inline code, not a fence).
  if (marks.startsWith("`") && info.includes("`")) return undefined;
  return { char: marks.charAt(0), length: marks.length, info };
}

/** A fence closes on a line of the same mark, at least as long as the opening one, with nothing else on it. */
function closes(line: string, fence: Fence): boolean {
  const marks = FENCE_CLOSE.exec(line)?.[1];
  return marks?.startsWith(fence.char) === true && marks.length >= fence.length;
}

/** The index of the line before `end` that closes the fence opened at `from`, or -1 when it never closes. */
function closingLine(lines: readonly string[], from: number, fence: Fence, end = lines.length): number {
  for (let j = from + 1; j < end; j++) if (closes(lines[j] ?? "", fence)) return j;
  return -1;
}

export interface PageViewRef {
  readonly name: string;
  /** 1-based line in the page body. */
  readonly line: number;
}

/**
 * How a `lares-view` block lays out its views. `auto` (no number) is the area page's own grid: normal charts two by
 * two, and wide charts, tables, numbers and boards on a row of their own. `2` puts any two views side by side (a
 * stat beside a table); `1` gives every view its own row.
 */
export type PageViewColumns = "auto" | 1 | 2;

/** The widths of the two columns of a `lares-columns` block. */
export type PageColumnsRatio = "1:1" | "1:2" | "2:1";

/** A part of a page that can stand in a column: text, a `lares-view` block or a `lares-card` block. */
export type PageLeafSegment =
  | { readonly kind: "text"; readonly text: string; readonly line: number }
  | {
      readonly kind: "views";
      readonly refs: readonly PageViewRef[];
      readonly columns: PageViewColumns;
      readonly line: number;
    }
  | {
      readonly kind: "card";
      /** The stat view, then the table view, as written (fewer when the block names fewer). */
      readonly refs: readonly PageViewRef[];
      readonly line: number;
    };

export type PageSegment =
  | PageLeafSegment
  | {
      readonly kind: "columns";
      readonly ratio: PageColumnsRatio;
      readonly parts: readonly [readonly PageLeafSegment[], readonly PageLeafSegment[]];
      readonly line: number;
    };

/** A fence that cannot be used as written: what it was and where (1-based line in the page body). */
export interface PageBlockProblem {
  readonly line: number;
  readonly message: string;
}

export interface ParsedPage {
  readonly segments: readonly PageSegment[];
  readonly problems: readonly PageBlockProblem[];
}

/** The info word of the fence that sets a stat and a table in one card. */
export const PAGE_CARD_FENCE = "lares-card";
/** The info word of the fence that sets two columns of ordinary Markdown side by side. */
export const PAGE_COLUMNS_FENCE = "lares-columns";
/** The line that ends the first column of a `lares-columns` block and starts the second. */
const COLUMN_BREAK = /^ {0,3}:::[ \t]*$/;
const RATIOS: readonly PageColumnsRatio[] = ["1:1", "1:2", "2:1"];

/** The view names of a fence's lines, at most `limit`; a bad or surplus name is skipped with a problem. */
function fenceNames(
  lines: readonly string[],
  from: number,
  to: number,
  limit: number,
  word: string,
  problems: PageBlockProblem[],
): PageViewRef[] {
  const refs: PageViewRef[] = [];
  for (let k = from; k < to; k++) {
    const name = (lines[k] ?? "").trim();
    if (name === "") continue;
    if (!VIEW_NAME.test(name)) {
      problems.push({
        line: k + 1,
        message: "A view name is lowercase letters, digits and dashes: the line is skipped",
      });
    } else if (refs.length >= limit) {
      problems.push({ line: k + 1, message: `A ${word} block places at most ${limit} views: "${name}" is skipped` });
    } else {
      refs.push({ name, line: k + 1 });
    }
  }
  return refs;
}

/**
 * The segments of lines `[from, to)`. `inColumn` is true inside a `lares-columns` block, where another
 * `lares-columns` block is text (columns do not nest) and a block that never closes is most likely a fence as long
 * as the outer one.
 */
function parseLines(
  lines: readonly string[],
  from: number,
  to: number,
  inColumn: boolean,
  problems: PageBlockProblem[],
): PageSegment[] {
  const segments: PageSegment[] = [];
  let text: string[] = [];
  let textLine = from + 1;
  const flush = () => {
    if (text.length > 0) segments.push({ kind: "text", text: text.join("\n"), line: textLine });
    text = [];
  };
  const keep = (a: number, b: number) => {
    if (text.length === 0) textLine = a + 1;
    for (let k = a; k <= b; k++) text.push(lines[k] ?? "");
  };
  const hint = inColumn ? `; inside ${PAGE_COLUMNS_FENCE}, give the outer fence more marks than the inner ones` : "";

  for (let i = from; i < to; ) {
    const fence = openingFence(lines[i] ?? "");
    if (fence === undefined) {
      keep(i, i);
      i++;
      continue;
    }
    const close = closingLine(lines, i, fence, to);
    const end = close === -1 ? to - 1 : close;
    const [word = "", ...rest] = fence.info.split(/\s+/);
    const known = word === PAGE_VIEW_FENCE || word === PAGE_CARD_FENCE || word === PAGE_COLUMNS_FENCE;
    if (!known) {
      keep(i, end);
      i = end + 1;
      continue;
    }
    if (close === -1) {
      problems.push({ line: i + 1, message: `A ${word} block is never closed: it is shown as text${hint}` });
      keep(i, end);
      i = end + 1;
      continue;
    }
    if (word === PAGE_COLUMNS_FENCE && inColumn) {
      problems.push({
        line: i + 1,
        message: `A ${word} block cannot hold another one: the inner one is shown as text`,
      });
      keep(i, end);
      i = end + 1;
      continue;
    }
    flush();
    if (word === PAGE_VIEW_FENCE) {
      let columns: PageViewColumns = "auto";
      if (rest.length === 1 && (rest[0] === "1" || rest[0] === "2")) columns = rest[0] === "1" ? 1 : 2;
      else if (rest.length > 0) {
        problems.push({
          line: i + 1,
          message: `The columns of a ${word} block are 1 or 2: it uses the default layout`,
        });
      }
      const refs = fenceNames(lines, i + 1, close, PAGE_VIEWS_PER_FENCE, word, problems);
      if (refs.length === 0) problems.push({ line: i + 1, message: `A ${word} block names no view: it shows nothing` });
      segments.push({ kind: "views", refs, columns, line: i + 1 });
    } else if (word === PAGE_CARD_FENCE) {
      if (rest.length > 0)
        problems.push({ line: i + 1, message: `A ${word} block takes no options: they are ignored` });
      const refs = fenceNames(lines, i + 1, close, 2, word, problems);
      if (refs.length === 0) problems.push({ line: i + 1, message: `A ${word} block names no view: it shows nothing` });
      else if (refs.length === 1) {
        problems.push({
          line: i + 1,
          message: `A ${word} block names a stat view and then a table view: "${refs[0]?.name}" is shown on its own`,
        });
      }
      segments.push({ kind: "card", refs, line: i + 1 });
    } else {
      segments.push(parseColumns(lines, i, close, rest, problems));
    }
    i = close + 1;
  }
  flush();
  return segments;
}

/** Only text, `lares-view` and `lares-card` segments come out of a column (`parseLines` with `inColumn`). */
function leaves(segments: readonly PageSegment[]): PageLeafSegment[] {
  return segments.filter((s): s is PageLeafSegment => s.kind !== "columns");
}

/** A `lares-columns` block opened at `open` and closed at `close`: two columns split by the first `:::` line. */
function parseColumns(
  lines: readonly string[],
  open: number,
  close: number,
  options: readonly string[],
  problems: PageBlockProblem[],
): PageSegment {
  let ratio: PageColumnsRatio = "1:1";
  const asked = options[0];
  if (options.length === 1 && RATIOS.includes(asked as PageColumnsRatio)) ratio = asked as PageColumnsRatio;
  else if (options.length > 0) {
    problems.push({
      line: open + 1,
      message: `The widths of a ${PAGE_COLUMNS_FENCE} block are 1:1, 1:2 or 2:1: it uses equal columns`,
    });
  }
  // The break is a `:::` line outside fenced code (a `:::` inside an example or a block is not one).
  let split = -1;
  for (let k = open + 1; k < close && split === -1; k++) {
    const fence = openingFence(lines[k] ?? "");
    if (fence !== undefined) {
      const inner = closingLine(lines, k, fence, close);
      if (inner === -1) break;
      k = inner;
    } else if (COLUMN_BREAK.test(lines[k] ?? "")) split = k;
  }
  if (split === -1) {
    problems.push({
      line: open + 1,
      message: `A ${PAGE_COLUMNS_FENCE} block needs a ::: line between its two columns: it is shown as one column`,
    });
    return {
      kind: "columns",
      ratio,
      parts: [leaves(parseLines(lines, open + 1, close, true, problems)), []],
      line: open + 1,
    };
  }
  const first = leaves(parseLines(lines, open + 1, split, true, problems));
  const second = leaves(parseLines(lines, split + 1, close, true, problems));
  return { kind: "columns", ratio, parts: [first, second], line: open + 1 };
}

/**
 * Splits a page body into text and its blocks: `lares-view`, `lares-card` and `lares-columns` (whose two columns
 * hold text, `lares-view` and `lares-card` blocks). Other fenced code (of any length or mark) is text, and a block
 * written inside it, as in an example, is never read as one: a fence closes only on a line of the same mark that is
 * at least as long as its opening. A block that never closes stays text. Never throws.
 */
export function parsePageBody(body: string): ParsedPage {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const problems: PageBlockProblem[] = [];
  return { segments: parseLines(lines, 0, lines.length, false, problems), problems };
}

/** A block of a composed page that can stand in a column. */
export type PageLeafBlock =
  | {
      readonly kind: "text";
      /** The human label of the section: its first heading (without Markdown marks), else `Notes`. */
      readonly label: string;
      readonly text: string;
    }
  | { readonly kind: "views"; readonly columns: PageViewColumns; readonly views: readonly ViewRecord[] }
  /** A stat and a table in one card: the stat's title heads it, the table is its second section. */
  | { readonly kind: "card"; readonly stat: ViewRecord; readonly table: ViewRecord };

/** A block of a composed page: a stretch of Markdown, the views one fence places, a card, or two columns of these. */
export type PageBlock =
  | PageLeafBlock
  | {
      readonly kind: "columns";
      readonly ratio: PageColumnsRatio;
      readonly columns: readonly [readonly PageLeafBlock[], readonly PageLeafBlock[]];
    };

const SECTION_FALLBACK = "Notes";

/** Plain words of a heading: links give their text, and emphasis and code marks are dropped. */
function plainHeading(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The label of a stretch of Markdown: its first heading outside fenced code, else `Notes`. */
export function sectionLabel(text: string): string {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const fence = openingFence(lines[i] ?? "");
    if (fence !== undefined) {
      const close = closingLine(lines, i, fence);
      if (close === -1) break;
      i = close;
      continue;
    }
    const heading = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(lines[i] ?? "");
    const label = heading === null ? "" : plainHeading(heading[1] ?? "");
    if (label !== "") return label;
  }
  return SECTION_FALLBACK;
}

interface ReferenceProblem {
  readonly line: number;
  readonly kind: "unknown" | "misplaced" | "duplicate" | "card";
  readonly name: string;
  /** The card's table view, for a `card` problem. */
  readonly other?: string;
}

/**
 * Resolves the blocks against the views of the tab: each name once, at its first place. `blocks` keep only what
 * resolved; the views no block names are returned in `rest`, in the tab's own order. A card whose views are not a
 * stat and then a table shows the views it found as plain views, so no view is lost.
 */
function resolve(
  segments: readonly PageSegment[],
  tabViews: readonly ViewRecord[],
  known: ReadonlySet<string>,
): { blocks: PageBlock[]; rest: ViewRecord[]; problems: ReferenceProblem[] } {
  const byName = new Map(tabViews.map((v) => [v.name, v]));
  const used = new Set<string>();
  const problems: ReferenceProblem[] = [];
  const take = ({ name, line }: PageViewRef): ViewRecord | undefined => {
    const view = byName.get(name);
    if (view === undefined) problems.push({ line, kind: known.has(name) ? "misplaced" : "unknown", name });
    else if (used.has(name)) problems.push({ line, kind: "duplicate", name });
    else {
      used.add(name);
      return view;
    }
    return undefined;
  };
  const leaf = (segment: PageLeafSegment): PageLeafBlock | undefined => {
    if (segment.kind === "text") {
      return segment.text.trim() === ""
        ? undefined
        : { kind: "text", label: sectionLabel(segment.text), text: segment.text.replace(/^\n+|\n+$/g, "") };
    }
    const views = segment.refs.map(take);
    if (segment.kind === "card") {
      const [stat, table] = views;
      if (stat?.kind === "stat" && table?.kind === "table") return { kind: "card", stat, table };
      if (stat !== undefined && table !== undefined) {
        problems.push({ line: segment.line, kind: "card", name: stat.name, other: table.name });
      }
    }
    const found = views.filter((v): v is ViewRecord => v !== undefined);
    if (found.length === 0) return undefined;
    return { kind: "views", columns: segment.kind === "views" ? segment.columns : "auto", views: found };
  };
  const leavesOf = (part: readonly PageLeafSegment[]) =>
    part.map(leaf).filter((b): b is PageLeafBlock => b !== undefined);

  const blocks: PageBlock[] = [];
  for (const segment of segments) {
    if (segment.kind !== "columns") {
      const block = leaf(segment);
      if (block !== undefined) blocks.push(block);
      continue;
    }
    const columns = [leavesOf(segment.parts[0]), leavesOf(segment.parts[1])] as const;
    if (columns[0].length + columns[1].length > 0) blocks.push({ kind: "columns", ratio: segment.ratio, columns });
  }
  return { blocks, rest: tabViews.filter((v) => !used.has(v.name)), problems };
}

/**
 * The blocks of an approved page, in the order the page reads: its text and the views its blocks place, then one
 * more `views` block (the area page's own grid) with the tab's views no block names, in the tab's order. A broken
 * reference (no such view, a view of another tab, a repeat) is skipped; `tabViews` is the tab's `views` from
 * `areaTabs`.
 */
export function composePage(body: string, tabViews: readonly ViewRecord[]): PageBlock[] {
  const { blocks, rest } = resolve(parsePageBody(body).segments, tabViews, new Set(tabViews.map((v) => v.name)));
  return rest.length > 0 ? [...blocks, { kind: "views", columns: "auto", views: rest }] : blocks;
}

const REFERENCE_CODES = {
  unknown: "framework.page-view-unknown",
  misplaced: "framework.page-view-misplaced",
  duplicate: "framework.page-view-duplicate",
  card: "framework.page-block-invalid",
} as const;

const STATUS = /^areas\/([^/]+)\/status\.md$/;

/**
 * Warnings for `pages` in the status notes and for the pages themselves (every one is a warning: the page that can
 * be composed is composed, the rest is skipped): an entry for a reserved, too long, repeated or colliding tab (or
 * file), a page file that is not in the vault, a page the dashboard does not show (one generic warning on the
 * status note, with nothing from the page: its text, fields and fence names are never read), a `lares-view`,
 * `lares-card` or `lares-columns` fence that cannot be used as written (a card of other kinds of view included), and a view it names that does not exist, sits on another tab or area, or is
 * already placed. The shape of `pages` (a mapping of tab labels to safe `*.md` file names) is the status schema's to
 * report. `files` is the vault's files by path.
 */
export function pageIssues(snapshot: VaultSnapshot, files: ReadonlyMap<VaultPath, string>): DataIssue[] {
  const issues: DataIssue[] = [];
  const known = new Set(snapshot.views.map((v) => v.name));
  for (const note of snapshot.notes) {
    const area = STATUS.exec(note.path)?.[1];
    if (area === undefined || note.frontmatter["pages"] === undefined) continue;
    const reading = readPages(note.frontmatter);
    for (const { key, message } of reading.problems) {
      issues.push(issue("framework.page-invalid", note.path, message, { field: `pages.${key}` }, "warning"));
    }
    if (reading.pages.length === 0) continue;
    const tabs: readonly AreaTab[] = areaTabs(snapshot, area);
    for (const declaration of reading.pages) {
      const path = `areas/${area}/${PAGES_DIR}/${declaration.file}` as VaultPath;
      const text = files.get(path);
      if (text === undefined) {
        issues.push(
          issue(
            "framework.page-missing",
            note.path,
            `Tab "${declaration.key}" names ${path}, which is not in the vault: the tab shows its views as usual`,
            { field: `pages.${declaration.key}` },
            "warning",
          ),
        );
        continue;
      }
      const read = readPageFile(path, text);
      if (!read.ok) {
        issues.push(
          issue(
            "framework.page-withheld",
            note.path,
            `Tab "${declaration.key}" names a page the dashboard does not show (it is marked private or restricted, is in a hidden folder, or its frontmatter cannot be read): the tab shows its views as usual`,
            { field: `pages.${declaration.key}` },
            "warning",
          ),
        );
        continue;
      }
      // Lines are reported in the file, not in the body.
      const at = (line: number) => read.bodyStartLine + line - 1;
      const page = parsePageBody(read.body);
      for (const problem of page.problems) {
        issues.push(
          issue("framework.page-block-invalid", path, problem.message, { line: at(problem.line) }, "warning"),
        );
      }
      const tab = tabs.find((t) => t.slug === declaration.slug);
      if (tab !== undefined && !sameLabel(tab.label, declaration.key)) {
        issues.push(
          issue(
            "framework.page-invalid",
            note.path,
            `Tab "${declaration.key}" opens the same tab as "${tab.label}" (address ${tab.slug}): the page is used there`,
            { field: `pages.${declaration.key}` },
            "warning",
          ),
        );
      }
      for (const problem of resolve(page.segments, tab?.views ?? [], known).problems) {
        const code = REFERENCE_CODES[problem.kind];
        const message =
          problem.kind === "unknown"
            ? `"${problem.name}" matches no view (.lares/views/${problem.name}.view.yaml): it is skipped`
            : problem.kind === "misplaced"
              ? `View "${problem.name}" is not placed on tab "${declaration.key}" of area "${area}": it is skipped`
              : problem.kind === "card"
                ? `A ${PAGE_CARD_FENCE} block takes a stat view and then a table view: "${problem.name}" and "${problem.other}" are shown as plain views`
                : `View "${problem.name}" is placed more than once: the first place is used`;
        issues.push(issue(code, path, message, { line: at(problem.line) }, "warning"));
      }
    }
  }
  return issues;
}
