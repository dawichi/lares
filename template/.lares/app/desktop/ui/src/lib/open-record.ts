/**
 * A record sheet that stays open while the vault refreshes. A record is identified by its file and row number, but a
 * row number can point at another record once the file is edited from outside (a row inserted above it), so the
 * record is found again in the new rows before the sheet shows anything: by its `id` when it has one (every
 * registry does), else an unchanged row, then the same row edited in place, then the same row moved. A record that
 * can't be told from its neighbours is closed, never swapped for one of them.
 */
import type { ViewRecordRow } from "@lares/core";

const same = (a: ViewRecordRow, b: ViewRecordRow) => JSON.stringify(a.values) === JSON.stringify(b.values);

/**
 * The open record as it is in `records` now, or null when it is gone or can't be told from another row.
 * `titleField` is the column that names a row. A typed note is one record per file, so its file identifies it.
 */
export function refreshedRecord(
  open: ViewRecordRow | null,
  records: readonly ViewRecordRow[],
  titleField: string,
  note: boolean,
): ViewRecordRow | null {
  if (open === null) return null;
  const inFile = records.filter((record) => record.path === open.path);
  if (note) return inFile[0] ?? null;
  const id = open.values["id"];
  if ((typeof id === "string" && id !== "") || typeof id === "number") {
    const named = inFile.filter((record) => record.values["id"] === id);
    return named.length === 1 ? (named[0] ?? null) : null;
  }
  const title = (record: ViewRecordRow) => String(record.values[titleField] ?? "");
  const here = inFile.find((record) => record.line === open.line);
  if (here !== undefined && same(here, open)) return here;
  const unchanged = inFile.filter((record) => same(record, open));
  if (unchanged.length === 1) return unchanged[0] ?? null;
  if (here !== undefined && title(here) === title(open)) return here;
  const titled = inFile.filter((record) => title(record) === title(open));
  return titled.length === 1 ? (titled[0] ?? null) : null;
}
