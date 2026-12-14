import { type DataIssue, issue } from "./issues.ts";
import { normalizeText } from "./text.ts";
import type { VaultPath } from "./vault-path.ts";

export interface TableRow {
  /** 1-based line of the row in the file. */
  readonly line: number;
  /** Cells by header name. Empty cells are absent. */
  readonly cells: Readonly<Record<string, string>>;
}

export interface ParsedTable {
  readonly headerLine: number;
  readonly headers: readonly string[];
  readonly rows: readonly TableRow[];
}

const DELIMITER_CELL = /^:?-+:?$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Splits a GFM table line into trimmed cells, honouring `\|` escapes. */
export function splitTableLine(line: string): string[] {
  let content = line.trim();
  if (content.startsWith("|")) content = content.slice(1);
  if (content.endsWith("|") && !content.endsWith("\\|")) content = content.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < content.length; i++) {
    const char = content.charAt(i);
    if (char === "\\" && content.charAt(i + 1) === "|") {
      current += "|";
      i++;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isDelimiterRow(line: string, expectedCells: number): boolean {
  if (!line.includes("-")) return false;
  const cells = splitTableLine(line);
  return cells.length === expectedCells && cells.every((cell) => DELIMITER_CELL.test(cell));
}

/**
 * Finds the first GFM table outside fenced code blocks and returns its rows keyed by header name.
 * Follows GFM semantics: missing trailing cells are empty, extra cells are ignored.
 * Returns `table: null` with a `registry.no-table` issue when there is none. Never throws.
 */
export function parseFirstTable(
  path: VaultPath,
  rawText: string,
  firstLine = 1,
): { table: ParsedTable | null; issues: DataIssue[] } {
  const lines = normalizeText(rawText).split("\n");
  let fence: string | null = null;
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i] ?? "";
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch?.[1] !== undefined) {
      const marker = fenceMatch[1];
      if (fence === null) fence = marker;
      else if (marker.charAt(0) === fence.charAt(0) && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null || !line.includes("|")) continue;
    const headers = splitTableLine(line);
    if (!isDelimiterRow(lines[i + 1] ?? "", headers.length)) continue;

    const issues: DataIssue[] = [];
    const headerLine = firstLine + i;
    const seen = new Set<string>();
    for (const header of headers) {
      if (seen.has(header)) {
        issues.push(
          issue("registry.duplicate-column", path, `Column "${header}" appears twice`, {
            line: headerLine,
            field: header,
          }),
        );
      }
      seen.add(header);
    }

    const rows: TableRow[] = [];
    for (let j = i + 2; j < lines.length; j++) {
      const rowLine = lines[j] ?? "";
      if (rowLine.trim() === "" || !rowLine.includes("|")) break;
      const values = splitTableLine(rowLine);
      const cells: Record<string, string> = {};
      headers.forEach((header, index) => {
        const value = values[index];
        if (value !== undefined && value !== "" && !(header in cells)) cells[header] = value;
      });
      rows.push({ line: firstLine + j, cells });
    }
    // A blank line ends a GFM table. Flag detached records instead of silently losing them.
    const id = headers.indexOf("id");
    if (id >= 0) {
      for (let j = i + 2 + rows.length; j < lines.length; j++) {
        const tail = lines[j] ?? "";
        const marker = FENCE.exec(tail)?.[1];
        if (marker) {
          if (!fence) fence = marker;
          else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
          continue;
        }
        if (fence || !tail.includes("|")) continue;
        const cells = splitTableLine(tail);
        if (
          /^[LRD]-\d{3,}$/.test(cells[id] ?? "") ||
          (cells.length === headers.length && !isDelimiterRow(tail, headers.length))
        ) {
          issues.push(
            issue(
              "registry.orphan-row",
              path,
              "Possible record outside the first table. Join detached rows or fence examples.",
              { line: firstLine + j },
            ),
          );
          break;
        }
      }
    }
    return { table: { headerLine, headers, rows }, issues };
  }
  return { table: null, issues: [issue("registry.no-table", path, "No table found in registry file")] };
}
