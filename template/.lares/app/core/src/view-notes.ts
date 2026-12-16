/**
 * Typed notes as a view source (v0.3.0, spec/views.md "Typed notes"): `source: { notes: { type: ticket, path?: areas/work/ } }`.
 * Every note of that type (optionally under a folder) is one row: its frontmatter fields plus `title` and `path`.
 *
 * Reading follows the same privacy rules as context and search (`visiblePath`, `withheld`): notes in `private/`,
 * `restricted/` or `local-only/` folders, and notes marked `private`, `audience` or `processing`, are never rows.
 * Only frontmatter is read, never a note's body. Values are bounded and plain: text, numbers, booleans, lists of
 * text, and addresses (an object with a `url` becomes that address when the link rule allows it, else nothing).
 * Pure; no I/O.
 */
import { visiblePath, withheld } from "./context.ts";
import { isAllowedExternalUrl } from "./external-links.ts";
import type { NoteRecord } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";
import type { ChartRow, ViewRecordRow, ViewRow, ViewValue } from "./views.ts";

/** Fields every note row has, besides its frontmatter. */
export const NOTE_FIELDS: readonly string[] = ["title", "path", "type"];
const MAX_TEXT = 2000;
const MAX_ITEMS = 50;
const KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

/** A folder filter as a normalized prefix (`areas/work/`; "" for none), or null when it isn't a plain relative folder. */
export function noteFolder(path: string | undefined): string | null {
  if (path === undefined) return "";
  if (path.includes("\\") || path.includes("\0")) return null;
  const segments = path.replace(/\/$/, "").split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
  return `${segments.join("/")}/`;
}

const text = (value: string): string => (value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value);

/** The address of an object value such as `{ key: ENG-1, url: https://… }`: only an allowed https link, else null. */
function addressOf(value: unknown): string | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const url = (value as Record<string, unknown>)["url"];
  return typeof url === "string" && isAllowedExternalUrl(url) ? url : null;
}

function item(value: unknown): string | null {
  if (typeof value === "string") return value === "" ? null : text(value);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "boolean") return String(value);
  return addressOf(value);
}

/**
 * A frontmatter value as a row value. Text, finite numbers and booleans stay; a list becomes a list of text
 * (at most 50 items, nested lists and unusable items left out); an object becomes its allowed `url`, else null.
 */
export function noteFieldValue(value: unknown): ViewValue {
  if (typeof value === "string") return text(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ITEMS)
      .map(item)
      .filter((v): v is string => v !== null);
  }
  return addressOf(value);
}

/** The name a note shows when its frontmatter has no title: the file name, words apart. */
function fileTitle(path: string): string {
  const name = path.split("/").at(-1)?.replace(/\.md$/i, "") ?? path;
  return name.replace(/[-_]+/g, " ").trim() || name;
}

/** Whether a note may be a row: a typed note of the source, in its folder, and not withheld from context. */
export function viewableNote(note: NoteRecord, source: { readonly type: string; readonly path?: string }): boolean {
  const folder = noteFolder(source.path);
  return (
    folder !== null &&
    note.type === source.type &&
    note.path.startsWith(folder) &&
    visiblePath(note.path) &&
    !withheld(Object.entries(note.frontmatter))
  );
}

export function noteRow(note: NoteRecord): ViewRow {
  const row: ViewRow = {};
  const named = note.frontmatter["title"];
  row["title"] = typeof named === "string" && named.trim() !== "" ? text(named.trim()) : fileTitle(note.path);
  for (const [key, value] of Object.entries(note.frontmatter)) {
    if (!KEY.test(key) || key === "__proto__" || NOTE_FIELDS.includes(key)) continue;
    row[key] = noteFieldValue(value);
  }
  row["type"] = note.type;
  row["path"] = note.path;
  return row;
}

/** The rows of a notes source, in path order. A row's `line` is 1: the note is the record. */
export function noteRecords(
  notes: readonly NoteRecord[],
  source: { readonly type: string; readonly path?: string },
): ViewRecordRow[] {
  return notes
    .filter((n) => viewableNote(n, source))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((n) => ({ path: n.path as VaultPath, line: 1, values: noteRow(n) }));
}

/** A row for charts and tiles: lists become comma-separated text. */
export function scalarRow(row: ViewRow): ChartRow {
  const out: ChartRow = {};
  for (const [key, value] of Object.entries(row))
    out[key] = typeof value === "object" && value !== null ? value.join(", ") : value;
  return out;
}

/** Every field name a notes source can show: the built-ins, the type schema's properties and the rows' own keys. */
export function noteFieldNames(rows: readonly ViewRecordRow[], schemaFields: readonly string[]): string[] {
  return [...new Set([...NOTE_FIELDS, ...schemaFields, ...rows.flatMap((r) => Object.keys(r.values))])];
}
