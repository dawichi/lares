import { type DataIssue, issue } from "./issues.ts";
import { normalizeText } from "./text.ts";
import type { VaultPath } from "./vault-path.ts";

export interface CsvRecord {
  /** 1-based line where the record starts. */
  readonly line: number;
  readonly fields: readonly string[];
}

export type CsvParseResult =
  | { readonly ok: true; readonly records: readonly CsvRecord[] }
  | { readonly ok: false; readonly line: number; readonly message: string };

/**
 * Strict RFC 4180 parser (comma separator by default, double-quote quoting, `""` escapes, quoted newlines).
 * Import mappings may name another one-character separator (spec/finance-ledger.md).
 * Input is normalized to LF first. Blank lines (including a final newline) are not records.
 * Never throws: malformed input returns `ok: false` with the line where the bad record starts.
 */
export function parseCsv(rawText: string, separator = ","): CsvParseResult {
  if (separator.length !== 1 || separator === '"' || separator === "\n" || separator === "\r") {
    throw new Error(`Invalid CSV separator ${JSON.stringify(separator)}`);
  }
  const text = normalizeText(rawText);
  const records: CsvRecord[] = [];
  if (text === "") return { ok: true, records };

  let fields: string[] = [];
  let field = "";
  let line = 1;
  let recordLine = 1;
  let i = 0;
  let fieldStart = true;
  let quotedInRecord = false;

  const endRecord = () => {
    // A blank line (no fields, nothing quoted) is not a record.
    if (fields.length > 0 || field !== "" || quotedInRecord) {
      fields.push(field);
      records.push({ line: recordLine, fields });
    }
    fields = [];
    field = "";
    fieldStart = true;
    quotedInRecord = false;
  };

  while (i < text.length) {
    const char = text.charAt(i);
    if (fieldStart && char === '"') {
      // Quoted field.
      quotedInRecord = true;
      i++;
      let closed = false;
      while (i < text.length) {
        const c = text.charAt(i);
        if (c === '"') {
          if (text.charAt(i + 1) === '"') {
            field += '"';
            i += 2;
            continue;
          }
          closed = true;
          i++;
          break;
        }
        if (c === "\n") line++;
        field += c;
        i++;
      }
      if (!closed) return { ok: false, line: recordLine, message: "Unclosed quoted field" };
      const next = text.charAt(i);
      if (next !== separator && next !== "\n" && next !== "") {
        return { ok: false, line: recordLine, message: "Unexpected character after closing quote" };
      }
      fieldStart = false;
      continue;
    }
    if (char === separator) {
      fields.push(field);
      field = "";
      fieldStart = true;
      i++;
      continue;
    }
    if (char === "\n") {
      endRecord();
      i++;
      line++;
      recordLine = line;
      continue;
    }
    if (char === '"') return { ok: false, line: recordLine, message: "Quote inside an unquoted field" };
    field += char;
    fieldStart = false;
    i++;
  }
  endRecord();
  return { ok: true, records };
}

export interface CsvTable {
  readonly header: readonly string[];
  /** Data records with exactly `header.length` fields; empty fields are absent. */
  readonly rows: readonly { readonly line: number; readonly values: Readonly<Record<string, string>> }[];
}

/**
 * Parses a CSV with a header row into records keyed by column name.
 * Malformed input → `table: null` and `csv.malformed`. Ragged records are skipped with `csv.ragged-row`.
 */
export function readCsvTable(path: VaultPath, rawText: string): { table: CsvTable | null; issues: DataIssue[] } {
  const parsed = parseCsv(rawText);
  if (!parsed.ok) {
    return {
      table: null,
      issues: [issue("csv.malformed", path, `Malformed CSV: ${parsed.message}`, { line: parsed.line })],
    };
  }
  const [headerRecord, ...dataRecords] = parsed.records;
  if (headerRecord === undefined) {
    return {
      table: null,
      issues: [issue("csv.malformed", path, "CSV is empty: a header row is required", { line: 1 })],
    };
  }
  const header = headerRecord.fields.map((name) => name.trim());
  const issues: DataIssue[] = [];
  const seen = new Set<string>();
  for (const name of header) {
    if (seen.has(name))
      issues.push(issue("csv.duplicate-column", path, `Column "${name}" appears twice`, { line: 1, field: name }));
    seen.add(name);
  }
  const rows: { line: number; values: Record<string, string> }[] = [];
  for (const record of dataRecords) {
    if (record.fields.length !== header.length) {
      issues.push(
        issue("csv.ragged-row", path, `Record has ${record.fields.length} fields; the header has ${header.length}`, {
          line: record.line,
        }),
      );
      continue;
    }
    const values: Record<string, string> = {};
    header.forEach((name, index) => {
      const value = record.fields[index];
      if (value !== undefined && value !== "" && !(name in values)) values[name] = value;
    });
    rows.push({ line: record.line, values });
  }
  return { table: { header, rows }, issues };
}

/** One CSV record (RFC 4180): fields with a comma, quote or line break are quoted, quotes doubled. */
export function formatCsvRecord(fields: readonly string[]): string {
  return fields.map((f) => (/[",\n\r]/.test(f) ? `"${f.replaceAll('"', '""')}"` : f)).join(",");
}
