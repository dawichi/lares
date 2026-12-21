/**
 * Self-test for the width of rendered Markdown (markdown.tsx): the geometry a unit test cannot see. It renders the
 * real `Markdown` component with React into a temporary, isolated and invisible fixture in the live document (so the
 * real stylesheet and fonts apply), measures the laid-out boxes, and removes the fixture again. It reads nothing from
 * the vault and writes nothing. `checkMarkdownWidths()` is called by the built web and desktop walkthrough
 * (self-test.ts).
 */
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Markdown } from "./markdown.tsx";

export interface MarkdownWidthCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** Sub-pixel rounding and borders: a box this close to a limit is on it. */
const EPSILON = 1.5;

const PARAGRAPH =
  "A paragraph of ordinary prose that is long enough to fill several lines, so that its box reaches the widest the reading measure allows when the room around it is wider than that and stays inside the room when it is not. It keeps going for a little while longer, with a **strong** word, some `code` and a few more words to be sure.";

const UNBROKEN = "supercalifragilisticexpialidocious".repeat(5);

const PROSE_NOTE = [
  "# A heading that is set larger than the text around it and is long enough to wrap onto a second line here",
  "",
  PARAGRAPH,
  "",
  "## A smaller heading that is also long enough to wrap onto another line when the room is narrow",
  "",
  `- ${PARAGRAPH}`,
  "- A short item",
  "",
  `1. ${PARAGRAPH}`,
  "2. Another short item",
  "",
  `A word that cannot break anywhere: ${UNBROKEN}`,
].join("\n");

/** Five short columns: a table whose own width is between the reading measure and a wide page. */
const MEDIUM_TABLE = [
  "| Column one name | Column two name | Column three name | Column four name | Column five name |",
  "|---|---|---|---|---|",
  "| First row, cell one | First row, cell two | First row, cell three | First row, cell four | First row, cell five |",
  "| Second row, cell one | Second row, cell two | Second row, cell three | Second row, cell four | Second row, cell five |",
].join("\n");

/** Twelve short columns: wider than any page the check uses. */
const HUGE_TABLE = (() => {
  const columns = Array.from({ length: 12 }, (_, i) => `Column number ${i + 1}`);
  const cells = columns.map((_, i) => `A cell in column ${i + 1}`);
  return [`| ${columns.join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`, `| ${cells.join(" | ")} |`].join(
    "\n",
  );
})();

const SHORT_TABLE = ["| Name | Count |", "|---|---|", "| apples | 3 |", "| pears | 5 |"].join("\n");

const LONG_DESCRIPTION =
  "A long description of what happened, written as a full sentence and then a second one, so that the cell has far more text than its column can keep on one line next to the short cells of its row, and it has to wrap.";

/** A date, a file name, a short sentence and a long description in one row. */
const MIXED_TABLE = [
  "| Date | File | Next step | Description |",
  "|---|---|---|---|",
  `| 2026-03-14 | budget-review-notes.md | Pay the bill | ${LONG_DESCRIPTION} |`,
  `| 2026-04-02 | invoice-2026-q1-final.pdf | Call the bank | ${LONG_DESCRIPTION} |`,
].join("\n");

/** The same kinds of cell, with a description that fits next to them on a wide page. */
const FITTING_TABLE = [
  "| Date | File | Next step | Description |",
  "|---|---|---|---|",
  "| 2026-03-14 | budget-review-notes.md | Pay the bill | Settled with the bank after two calls |",
  "| 2026-04-02 | invoice-2026-q1-final.pdf | Call the bank | Waiting for their written answer |",
].join("\n");

const CODE = `\`\`\`\n${"const aVeryLongLineOfCode = computeSomething(withArguments, andMoreArguments, andEvenMore); ".repeat(4)}\n\`\`\``;

const FULL_NOTE = [PROSE_NOTE, MEDIUM_TABLE, HUGE_TABLE, SHORT_TABLE, MIXED_TABLE, CODE].join("\n\n");

interface Fixture {
  /** The element with the width the scenario sets (the page, a column, a sheet body). */
  readonly stage: HTMLElement;
  /** A block of exactly 72ch in the note's own text size: the reading measure, in pixels. */
  readonly measure: number;
  readonly dispose: () => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The fixture is out of sight and out of reach, but laid out, so every box has a real size. */
function mount(stageWidth: number, className: string, node: ReactNode): Fixture {
  const host = document.createElement("div");
  host.setAttribute("data-markdown-width-fixture", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;pointer-events:none;";
  const stage = document.createElement("div");
  stage.className = className;
  stage.style.width = `${stageWidth}px`;
  const probe = document.createElement("div");
  probe.style.cssText = "width:72ch;height:0;";
  host.append(stage, probe);
  document.body.append(host);
  const root = createRoot(stage);
  flushSync(() => root.render(node));
  return {
    stage,
    // Read when asked, after the fonts have loaded: the width of 72ch depends on the font.
    get measure() {
      return probe.getBoundingClientRect().width;
    },
    dispose: () => {
      flushSync(() => root.unmount());
      host.remove();
    },
  };
}

const widthOf = (el: Element) => el.getBoundingClientRect().width;

/** The visual lines a box's text occupies. */
function lineCount(el: Element): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  const tops = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => rect.top)
    .sort((a, b) => a - b);
  let lines = 0;
  let last = Number.NEGATIVE_INFINITY;
  for (const top of tops) {
    if (top - last > 4) lines++;
    last = top;
  }
  return lines;
}

const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));

/** The `<div>` that scrolls a table: the table's parent. */
const wrapperOf = (table: HTMLElement) => table.parentElement as HTMLElement;

const tableByHeader = (root: ParentNode, first: string) =>
  all(root, "table").find((t) => t.querySelector("th")?.textContent === first);

/** The cells of one column of a table, by the header's text. */
function column(table: HTMLElement, header: string): HTMLElement[] {
  const heads = all(table, "th");
  const index = heads.findIndex((th) => th.textContent === header);
  return all(table, "tbody tr").map((row) => row.children[index] as HTMLElement);
}

const px = (n: number) => `${Math.round(n)}px`;

/** A box is inside the room it has when nothing of it, or of what it holds, sticks out sideways. */
const contained = (stage: HTMLElement) => stage.scrollWidth <= stage.clientWidth + EPSILON;

type Verdict = string | null;

async function run(
  name: string,
  stageWidth: number,
  className: string,
  node: ReactNode,
  check: (fixture: Fixture) => Verdict,
): Promise<MarkdownWidthCheck> {
  let fixture: Fixture | null = null;
  try {
    fixture = mount(stageWidth, className, node);
    await document.fonts?.ready;
    await sleep(30);
    const problem = check(fixture);
    return { name, ok: problem === null, detail: problem ?? `${stageWidth}px wide` };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  } finally {
    fixture?.dispose();
  }
}

const PAGE = "flex flex-col";
const SHEET = "flex flex-col gap-6 overflow-y-auto p-6";
const COLUMNS = "grid grid-cols-2 gap-5";

/**
 * Renders real Markdown in a temporary fixture at several widths and checks the laid-out boxes: the reading measure
 * of prose, the width of tables and code, what wraps and what scrolls, and that nothing widens its page.
 */
export async function checkMarkdownWidths(): Promise<MarkdownWidthCheck[]> {
  const pageBefore = document.documentElement.scrollWidth;
  const results: MarkdownWidthCheck[] = [];
  const note = (text: string) => <Markdown text={text} />;

  // Wide page: prose keeps its measure, tables and code use the room.
  results.push(
    await run(
      "wide page: headings, paragraphs and lists keep the 72ch reading measure",
      1400,
      PAGE,
      note(PROSE_NOTE),
      (f) => {
        const blocks = all(f.stage, "h2, h3, p, ul, ol");
        for (const tag of ["H2", "H3", "P", "UL", "OL"]) {
          if (!blocks.some((b) => b.tagName === tag)) return `no ${tag.toLowerCase()} rendered`;
        }
        const wide = blocks.filter((b) => widthOf(b) > f.measure + EPSILON);
        if (wide.length > 0)
          return `${wide.map((b) => `${b.tagName} ${px(widthOf(b))}`).join(", ")} wider than ${px(f.measure)}`;
        const paragraph = f.stage.querySelector("p");
        if (!paragraph || widthOf(paragraph) < f.measure - EPSILON)
          return `a paragraph is ${px(paragraph ? widthOf(paragraph) : 0)}, narrower than the measure ${px(f.measure)}`;
        const heading = f.stage.querySelector("h2");
        if (!heading || widthOf(heading) < f.measure - EPSILON)
          return `a heading is ${px(heading ? widthOf(heading) : 0)}, narrower than the measure ${px(f.measure)}`;
        return null;
      },
    ),
  );

  results.push(
    await run(
      "wide page: a table wider than the measure takes the room its content needs, up to the page",
      1400,
      PAGE,
      note(MEDIUM_TABLE),
      (f) => {
        const table = f.stage.querySelector("table") as HTMLElement | null;
        if (!table) return "no table";
        const wrapper = wrapperOf(table);
        const width = widthOf(wrapper);
        if (width <= f.measure + 20) return `the table is ${px(width)}, not wider than the measure ${px(f.measure)}`;
        if (width > 1400 + EPSILON) return `the table is ${px(width)}, wider than the page`;
        if (wrapper.scrollWidth > wrapper.clientWidth + EPSILON)
          return `it scrolls (${px(wrapper.scrollWidth)} in ${px(wrapper.clientWidth)}) though the page has room`;
        return contained(f.stage) ? null : "the table widens the page";
      },
    ),
  );

  results.push(
    await run(
      "wide page: a table wider than the page fills it and scrolls inside its own box",
      1400,
      PAGE,
      note(HUGE_TABLE),
      (f) => {
        const table = f.stage.querySelector("table") as HTMLElement | null;
        if (!table) return "no table";
        const wrapper = wrapperOf(table);
        if (Math.abs(widthOf(wrapper) - 1400) > EPSILON)
          return `the table box is ${px(widthOf(wrapper))}, not the page's 1400px`;
        if (wrapper.scrollWidth <= wrapper.clientWidth + EPSILON) return "it does not scroll";
        if (getComputedStyle(wrapper).overflowX !== "auto")
          return `overflow-x is ${getComputedStyle(wrapper).overflowX}`;
        return contained(f.stage) ? null : "the table widens the page";
      },
    ),
  );

  results.push(
    await run(
      "wide page: a code block takes the available width, beyond the measure, and scrolls",
      1400,
      PAGE,
      note(CODE),
      (f) => {
        const pre = f.stage.querySelector("pre");
        if (!pre) return "no code block";
        if (Math.abs(widthOf(pre) - 1400) > EPSILON)
          return `the code block is ${px(widthOf(pre))}, not the page's 1400px`;
        if (widthOf(pre) <= f.measure + 20) return "the code block is held to the measure";
        if (pre.scrollWidth <= pre.clientWidth + EPSILON) return "a long line does not scroll";
        return contained(f.stage) ? null : "the code widens the page";
      },
    ),
  );

  // A short table is no narrower than the measure, or than the page when that is narrower.
  results.push(
    await run("short table: at least the reading measure on a wide page", 1400, PAGE, note(SHORT_TABLE), (f) => {
      const table = f.stage.querySelector("table") as HTMLElement | null;
      if (!table) return "no table";
      const width = widthOf(wrapperOf(table));
      if (Math.abs(width - f.measure) > EPSILON)
        return `the table is ${px(width)}, expected the measure ${px(f.measure)}`;
      return null;
    }),
  );
  results.push(
    await run(
      "short table: the whole page when the page is narrower than the measure",
      360,
      PAGE,
      note(SHORT_TABLE),
      (f) => {
        const table = f.stage.querySelector("table") as HTMLElement | null;
        if (!table) return "no table";
        const width = widthOf(wrapperOf(table));
        if (f.measure <= 360) return `fixture error: the measure ${px(f.measure)} fits in 360px`;
        if (Math.abs(width - 360) > EPSILON) return `the table is ${px(width)}, expected the page's 360px`;
        return contained(f.stage) ? null : "the table widens the page";
      },
    ),
  );

  // Date, file name and short sentence stay on one line while the long description is the cell that wraps.
  results.push(
    await run(
      "dates, file names and short sentences stay on one line when they fit",
      1400,
      PAGE,
      note(FITTING_TABLE),
      (f) => {
        const table = tableByHeader(f.stage, "Date");
        if (!table) return "no table";
        for (const cell of all(table, "td")) {
          const lines = lineCount(cell);
          if (lines !== 1) return `"${cell.textContent}" takes ${lines} lines`;
        }
        return null;
      },
    ),
  );
  results.push(
    await run(
      "a long description wraps before a date, a file name or a short sentence does",
      760,
      PAGE,
      note(MIXED_TABLE),
      (f) => {
        const table = tableByHeader(f.stage, "Date");
        if (!table) return "no table";
        for (const header of ["Date", "File", "Next step"]) {
          for (const cell of column(table, header)) {
            const lines = lineCount(cell);
            if (lines !== 1) return `${header} "${cell.textContent}" takes ${lines} lines`;
          }
        }
        const description = column(table, "Description")[0];
        if (!description || lineCount(description) < 2) return "the long description does not wrap";
        const wrapper = wrapperOf(table);
        if (wrapper.scrollWidth > wrapper.clientWidth + EPSILON)
          return "the table scrolls instead of wrapping the description";
        return contained(f.stage) ? null : "the table widens the page";
      },
    ),
  );

  // Narrow: the table scrolls in its wrapper and the date and file still do not break.
  results.push(
    await run(
      "narrow page: a table scrolls in its wrapper and keeps short cells whole",
      320,
      PAGE,
      note(MIXED_TABLE),
      (f) => {
        const table = tableByHeader(f.stage, "Date");
        if (!table) return "no table";
        const wrapper = wrapperOf(table);
        if (widthOf(wrapper) > 320 + EPSILON) return `the table box is ${px(widthOf(wrapper))} in a 320px page`;
        if (wrapper.scrollWidth <= wrapper.clientWidth + EPSILON) return "the table does not scroll";
        for (const header of ["Date", "File", "Next step"]) {
          for (const cell of column(table, header)) {
            if (lineCount(cell) !== 1) return `${header} "${cell.textContent}" is broken over lines`;
          }
        }
        return contained(f.stage) ? null : `the page is widened to ${px(f.stage.scrollWidth)}`;
      },
    ),
  );
  results.push(
    await run(
      "narrow page: prose, code and an unbreakable word stay inside the page",
      320,
      PAGE,
      note(`${PROSE_NOTE}\n\n${CODE}`),
      (f) => {
        const blocks = all(f.stage, "h2, h3, p, ul, ol, pre");
        const wide = blocks.filter((b) => widthOf(b) > 320 + EPSILON);
        if (wide.length > 0)
          return `${wide.map((b) => `${b.tagName} ${px(widthOf(b))}`).join(", ")} wider than the page`;
        const pre = f.stage.querySelector("pre");
        if (!pre || pre.scrollWidth <= pre.clientWidth + EPSILON) return "the code block does not scroll";
        return contained(f.stage) ? null : `the page is widened to ${px(f.stage.scrollWidth)}`;
      },
    ),
  );

  // Two columns: each note, as its own grid item, stays in its column.
  results.push(
    await run(
      "two columns: tables and code scroll inside their column without widening the grid",
      1000,
      COLUMNS,
      <>
        <Markdown text={FULL_NOTE} />
        <Markdown text={FULL_NOTE} />
      </>,
      (f) => {
        const column = (1000 - 20) / 2;
        const notes = all(f.stage, "[data-markdown]");
        if (notes.length !== 2) return `${notes.length} notes rendered`;
        for (const el of notes)
          if (widthOf(el) > column + EPSILON) return `a column is ${px(widthOf(el))}, over ${px(column)}`;
        for (const wrapper of all(f.stage, "table").map(wrapperOf)) {
          if (widthOf(wrapper) > column + EPSILON)
            return `a table box is ${px(widthOf(wrapper))}, over its column ${px(column)}`;
        }
        for (const pre of all(f.stage, "pre")) {
          if (widthOf(pre) > column + EPSILON)
            return `a code block is ${px(widthOf(pre))}, over its column ${px(column)}`;
        }
        const huge = tableByHeader(f.stage, "Column number 1");
        if (!huge || wrapperOf(huge).scrollWidth <= wrapperOf(huge).clientWidth + EPSILON)
          return "the wide table does not scroll";
        return contained(f.stage) ? null : `the grid is widened to ${px(f.stage.scrollWidth)}`;
      },
    ),
  );

  // A sheet's body: the same note as in the item sheet, inside a section of a padded column.
  results.push(
    await run(
      "sheet-sized column: the note stays inside the sheet",
      448,
      SHEET,
      <section className="flex flex-col gap-2">
        <h3>Note</h3>
        <Markdown text={FULL_NOTE} />
      </section>,
      (f) => {
        const inner = 448 - 48;
        const notes = all(f.stage, "[data-markdown]");
        if (notes.length !== 1) return `${notes.length} notes rendered`;
        if (widthOf(notes[0] as HTMLElement) > inner + EPSILON)
          return `the note is ${px(widthOf(notes[0] as HTMLElement))}, over ${px(inner)}`;
        for (const wrapper of all(f.stage, "table").map(wrapperOf)) {
          if (widthOf(wrapper) > inner + EPSILON) return `a table box is ${px(widthOf(wrapper))}, over ${px(inner)}`;
        }
        const mixed = tableByHeader(f.stage, "Date");
        if (!mixed) return "no table with a date";
        for (const cell of column(mixed, "Date"))
          if (lineCount(cell) !== 1) return `a date "${cell.textContent}" is broken over lines`;
        return contained(f.stage) ? null : `the sheet is widened to ${px(f.stage.scrollWidth)}`;
      },
    ),
  );

  // Overflow containment: with every scenario gone, the real page is exactly as wide as it was, and no fixture is left.
  const pageAfter = document.documentElement.scrollWidth;
  const left = document.querySelectorAll("[data-markdown-width-fixture]").length;
  results.push({
    name: "the fixtures leave the page unchanged",
    ok: pageAfter <= pageBefore + EPSILON && left === 0,
    detail:
      pageAfter <= pageBefore + EPSILON && left === 0
        ? `page width ${pageBefore}px, no fixture left`
        : `page width ${pageBefore}px before, ${pageAfter}px after; ${left} fixtures left`,
  });
  return results;
}
