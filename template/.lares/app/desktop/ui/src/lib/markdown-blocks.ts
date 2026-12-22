/**
 * The block structure of the safe Markdown subset (markdown.tsx renders it): headings, lists, tables, paragraphs,
 * block quotes and code, with fenced code read by markdown-fence.ts. Pure and total: every pass moves forward, so
 * malformed input cannot loop. A quote parses only its own lines, which are fewer than the whole, and quotes nest at
 * most `MAX_QUOTE_DEPTH` deep; a `>` line deeper than that stays a paragraph, as typed.
 */
import { splitTableLine } from "@lares/core";
import { openingFence, readFencedCode } from "./markdown-fence.ts";

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "pre"; text: string }
  | { kind: "quote"; blocks: Block[] };

const LIST = /^\s*([-*+]|\d+[.)])\s+/;
/** A quoted line: `>` after at most three spaces, then one optional space that belongs to the marker. */
const QUOTE = /^ {0,3}> ?/;
/** What ends a paragraph: a heading, a table row, a list item, and, where a quote may start, a `>` line. */
const ENDS_PARAGRAPH = /^(#{1,6}\s|\s*\||\s*([-*+]|\d+[.)])\s)/;
const ENDS_PARAGRAPH_OR_QUOTE = /^(#{1,6}\s|\s*\||\s*([-*+]|\d+[.)])\s| {0,3}>)/;

/** How many quotes may nest. */
export const MAX_QUOTE_DEPTH = 4;

export function parseBlocks(markdown: string, depth = 0): Block[] {
  const quoting = depth < MAX_QUOTE_DEPTH;
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "";
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (line.trim() === "") {
      i++;
    } else if (heading !== null) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      i++;
    } else if (openingFence(line) !== undefined) {
      const code = readFencedCode(lines, i);
      // `openingFence` held, so the code is read and `next` moves past the opening line.
      blocks.push({ kind: "pre", text: code?.text ?? line });
      i = code?.next ?? i + 1;
    } else if (quoting && QUOTE.test(line)) {
      // The quoted lines, markers removed, are parsed again: a quote holds paragraphs, lists, tables and code. A line
      // without a marker, blank or not, ends the quote.
      const body: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i] ?? ""); i++) body.push((lines[i] ?? "").replace(QUOTE, ""));
      blocks.push({ kind: "quote", blocks: parseBlocks(body.join("\n"), depth + 1) });
    } else if (line.trimStart().startsWith("|")) {
      const body: string[] = [];
      for (; i < lines.length && (lines[i] ?? "").trimStart().startsWith("|"); i++) body.push(lines[i] ?? "");
      const rows = body.map(splitTableLine);
      const separator = rows[1]?.every((c) => /^\s*:?-{2,}:?\s*$/.test(c)) === true;
      blocks.push(
        separator ? { kind: "table", rows: [rows[0] ?? [], ...rows.slice(2)] } : { kind: "pre", text: body.join("\n") },
      );
    } else if (LIST.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      for (; i < lines.length && LIST.test(lines[i] ?? ""); i++) items.push((lines[i] ?? "").replace(LIST, ""));
      blocks.push({ kind: "list", ordered, items });
    } else {
      // The first line always belongs to the paragraph, so every pass moves forward.
      const body: string[] = [line];
      for (
        i++;
        i < lines.length &&
        (lines[i] ?? "").trim() !== "" &&
        openingFence(lines[i] ?? "") === undefined &&
        !(quoting ? ENDS_PARAGRAPH_OR_QUOTE : ENDS_PARAGRAPH).test(lines[i] ?? "");
        i++
      ) {
        body.push(lines[i] ?? "");
      }
      blocks.push({ kind: "paragraph", text: body.join(" ") });
    }
  }
  return blocks;
}
