/**
 * `status.accumulated-history`: a nonblocking hint that an area's status note reads like a log (v0.5.3).
 *
 * `areas/<area>/status.md` is the current state and is rewritten in place; dated changes belong in the optional
 * sibling `areas/<area>/history.md`. The check is pure and objective: it counts what is on the page and never
 * reads meaning. It reports counts and one line, never text from the note, and nothing is moved for the owner.
 *
 * Counted outside the frontmatter, fenced code, HTML comments and tables (a "Since" column of dates is the
 * recommended decisions-in-force table, not a log):
 *
 * - **dated entries**: a list item, heading or line that starts with an ISO date (`2026-12-09: …`, `- **2026-12-09**
 *   …`), or a heading that contains one (`## Team (2026-11-25)`). A date in the middle of a sentence is not one.
 * - **marked lines**: lines with a `~~strikethrough~~` span or the word "superseded".
 * - **lines**: non-empty lines.
 *
 * The hint is shown when there are at least {@link DATED_STRONG} dated entries, or at least {@link DATED_WITH_SIGNAL}
 * together with {@link LONG_LINES} lines or {@link MARKED_LINES} marked lines. Size alone, strikethrough alone and
 * a single struck-out line never trigger it, so a long note of prose stays quiet.
 */
import { parseMarkdown } from "./frontmatter.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { VaultPath } from "./vault-path.ts";

export const DATED_STRONG = 20;
export const DATED_WITH_SIGNAL = 4;
export const LONG_LINES = 200;
export const MARKED_LINES = 3;

/** The history file that sits next to an area's status note. */
export const HISTORY_GUIDE = ".lares/skills/lares-memory/status-history.md";

const STATUS_PATH = /^areas\/([^/]+)\/status\.md$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const DATE = String.raw`(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)`;
const LEADING_DATE = new RegExp(String.raw`^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\[[ xX]\]\s+)?[*_\x60\[(~]*${DATE}`);
const HEADING_WITH_DATE = new RegExp(String.raw`^ {0,3}#{1,6}\s.*${DATE}`);
const DELIMITER_ROW = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const STRIKE = /~~[^~\s][^~]*~~/;
const SUPERSEDED = /\bsuperseded\b/i;
const CODE_SPAN = /(`+)[^`]*?\1/g;

export interface StatusHistorySignals {
  readonly dated: number;
  readonly marked: number;
  readonly lines: number;
  /** 1-based line (in the file) of the first dated entry, when there is one. */
  readonly firstDatedLine?: number;
}

/** Marks the lines of GFM tables: a header row with a delimiter row below it, the rows after, and any `|…` row. */
function tableLines(lines: readonly string[]): ReadonlySet<number> {
  const table = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*\|/.test(line)) table.add(i);
    if (i > 0 && line.includes("-") && DELIMITER_ROW.test(line) && (lines[i - 1] ?? "").includes("|")) {
      table.add(i - 1);
      table.add(i);
      for (let j = i + 1; j < lines.length && (lines[j] ?? "").trim() !== "" && (lines[j] ?? "").includes("|"); j++) {
        table.add(j);
      }
    }
  }
  return table;
}

/** The counts that decide the hint, for a note body that starts at file line `bodyStartLine`. */
export function statusHistorySignals(body: string, bodyStartLine = 1): StatusHistorySignals {
  const lines = body.split("\n");
  const table = tableLines(lines);
  let fence: string | null = null;
  let comment = false;
  let dated = 0;
  let marked = 0;
  let count = 0;
  let firstDatedLine: number | undefined;
  for (const [i, raw] of lines.entries()) {
    const marker = FENCE.exec(raw)?.[1];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null) continue;
    if (comment || raw.includes("<!--")) {
      comment = !raw.includes("-->") || raw.lastIndexOf("<!--") > raw.lastIndexOf("-->");
      continue;
    }
    if (raw.trim() === "") continue;
    count++;
    if (table.has(i)) continue;
    const line = raw.replace(CODE_SPAN, "");
    if (LEADING_DATE.test(line) || HEADING_WITH_DATE.test(line)) {
      dated++;
      firstDatedLine ??= bodyStartLine + i;
    }
    if (STRIKE.test(line) || SUPERSEDED.test(line)) marked++;
  }
  return { dated, marked, lines: count, ...(firstDatedLine !== undefined ? { firstDatedLine } : {}) };
}

/** Whether the counts say the note has become a log. */
export function accumulatesHistory(signals: StatusHistorySignals): boolean {
  if (signals.dated >= DATED_STRONG) return true;
  return signals.dated >= DATED_WITH_SIGNAL && (signals.lines >= LONG_LINES || signals.marked >= MARKED_LINES);
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** One warning for each `areas/<area>/status.md` that reads like a log. Reads only the status notes. */
export function statusHistoryIssues(files: ReadonlyMap<VaultPath, string>): DataIssue[] {
  const issues: DataIssue[] = [];
  for (const [path, raw] of files) {
    const area = STATUS_PATH.exec(path)?.[1];
    if (area === undefined) continue;
    const { body, bodyStartLine, issues: unreadable } = parseMarkdown(path, raw);
    if (unreadable.length > 0) continue;
    const signals = statusHistorySignals(body, bodyStartLine);
    if (!accumulatesHistory(signals)) continue;
    const counts = [
      plural(signals.dated, "dated entry", "dated entries"),
      ...(signals.marked > 0
        ? [
            plural(
              signals.marked,
              "line struck through or marked superseded",
              "lines struck through or marked superseded",
            ),
          ]
        : []),
      plural(signals.lines, "line", "lines"),
    ].join(", ");
    issues.push(
      issue(
        "status.accumulated-history",
        path,
        `Reads like a log (${counts}). Keep the current state here and move dated entries to areas/${area}/history.md; see ${HISTORY_GUIDE}. Nothing is moved automatically.`,
        { line: signals.firstDatedLine },
        "warning",
      ),
    );
  }
  return issues;
}
