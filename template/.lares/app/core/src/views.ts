/**
 * Declarative dashboard views (LARES-042, LARES-064): `.lares/views/<name>.view.yaml`, one view over one
 * dataset, registry or typed-note collection: a Vega-Lite chart, a table, stat tiles or a board (ADR 0019). Specified in spec/views.md; validated against `.lares/schemas/framework/view.schema.json`.
 * Charts never load data or navigate: `url`, `href`, `loader`, `data` and `datasets` are refused anywhere in
 * the chart, and Lares supplies the rows.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { SchemaSet } from "./schemas.ts";
import type { DatasetRecord, NoteRecord, RegistryRecord } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";
import { noteFieldNames, noteFolder, noteRecords, scalarRow } from "./view-notes.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const VIEWS_ROOT = ".lares/views/";
const VIEW_FILE = /^\.lares\/views\/([a-z0-9]+(?:-[a-z0-9]+)*)\.view\.yaml$/;
/** Keys a chart may not contain at any depth: data loading, navigation, and Lares-supplied data. */
export const FORBIDDEN_CHART_KEYS = ["url", "href", "loader", "data", "datasets"] as const;

export type ViewPlacement = "page" | { readonly area: string; readonly tab?: string };
/** The notes of one type, optionally under a folder (`path`, relative to the vault). */
export interface NotesSource {
  readonly type: string;
  readonly path?: string;
}
export type ViewSource = { readonly dataset: string } | { readonly registry: string } | { readonly notes: NotesSource };

/** What views read: the snapshot's datasets, registries and typed notes. */
export interface ViewSources {
  readonly datasets: ReadonlyMap<string, DatasetRecord>;
  readonly registries: readonly RegistryRecord[];
  readonly notes: readonly NoteRecord[];
}

/** A cell of a table or board: a scalar, or a list of text (a typed note's list field). */
export type ViewValue = string | number | boolean | null | readonly string[];
export type ViewRow = Record<string, ViewValue>;

/** The source's short name for display: the dataset or registry name, or `notes: <type>` (with its folder). */
export function viewSourceName(source: ViewSource): string {
  if ("dataset" in source) return source.dataset;
  if ("registry" in source) return source.registry;
  return `notes: ${source.notes.type}${source.notes.path !== undefined ? ` in ${source.notes.path}` : ""}`;
}
export type ViewKind = "chart" | "table" | "stat" | "board";
export const VIEW_KINDS: readonly ViewKind[] = ["chart", "table", "stat", "board"];

type Scalar = string | number | boolean;
/** A row condition; every condition of a filter must hold. */
export interface FilterCondition {
  readonly field: string;
  readonly equals?: Scalar;
  readonly not?: Scalar;
  readonly in?: readonly Scalar[];
  readonly gte?: string | number;
  readonly lte?: string | number;
  readonly empty?: boolean;
}
export type ValueFormat = "text" | "number" | "integer" | "money" | "date" | "percent";

export interface TableSpec {
  readonly columns: readonly {
    readonly field: string;
    readonly label?: string;
    readonly format?: ValueFormat;
    readonly currency?: string;
  }[];
  readonly filter?: readonly FilterCondition[];
  readonly sort?: readonly { readonly field: string; readonly order?: "asc" | "desc" }[];
  readonly group?: string;
  readonly limit?: number;
  readonly detail?: boolean;
}

export interface StatTile {
  readonly label: string;
  readonly aggregate: "count" | "sum" | "average" | "min" | "max" | "latest";
  readonly field?: string;
  /** For `latest`: the field that orders rows (default: the period field). */
  readonly by?: string;
  readonly filter?: readonly FilterCondition[];
  readonly format?: ValueFormat;
  readonly currency?: string;
  readonly compare?: "previous";
  /** With a period: "current" (default) counts the current period only, "all" every row. */
  readonly period?: "current" | "all";
}

export interface StatSpec {
  /**
   * Tiles count one period of `field`: the one holding today (`anchor: today`, the default) or the latest one that
   * has rows and isn't after today (`anchor: latest`), and compare it with the period before.
   */
  readonly period?: { readonly field: string; readonly unit: "month" | "year"; readonly anchor?: "today" | "latest" };
  readonly tiles: readonly StatTile[];
}

export interface BoardSpec {
  readonly group: string;
  readonly columns?: readonly string[];
  readonly title: string;
  readonly subtitle?: string;
  readonly fields?: readonly string[];
  readonly filter?: readonly FilterCondition[];
  readonly sort?: { readonly field: string; readonly order?: "asc" | "desc" };
}

export interface ViewRecord {
  readonly name: string;
  readonly path: VaultPath;
  readonly title: string;
  readonly description?: string;
  readonly placement: ViewPlacement;
  readonly source: ViewSource;
  readonly kind: ViewKind;
  readonly size?: "normal" | "wide";
  /** A Vega-Lite spec without data (kind "chart"). */
  readonly chart?: Readonly<Record<string, unknown>>;
  readonly table?: TableSpec;
  readonly stat?: StatSpec;
  readonly board?: BoardSpec;
}

/** Every field name a table, stat or board view refers to. */
export function viewFields(view: Pick<ViewRecord, "table" | "stat" | "board">): string[] {
  const fields: string[] = [];
  const filter = (f: readonly FilterCondition[] | undefined) => {
    for (const c of f ?? []) fields.push(c.field);
  };
  if (view.table !== undefined) {
    for (const c of view.table.columns) fields.push(c.field);
    for (const s of view.table.sort ?? []) fields.push(s.field);
    if (view.table.group !== undefined) fields.push(view.table.group);
    filter(view.table.filter);
  }
  if (view.stat !== undefined) {
    if (view.stat.period !== undefined) fields.push(view.stat.period.field);
    for (const t of view.stat.tiles) {
      if (t.field !== undefined) fields.push(t.field);
      if (t.by !== undefined) fields.push(t.by);
      filter(t.filter);
    }
  }
  if (view.board !== undefined) {
    const b = view.board;
    fields.push(b.group, b.title, ...(b.subtitle !== undefined ? [b.subtitle] : []), ...(b.fields ?? []));
    if (b.sort !== undefined) fields.push(b.sort.field);
    filter(b.filter);
  }
  return [...new Set(fields)];
}

export function isViewFile(path: string): boolean {
  return VIEW_FILE.test(path);
}

function forbiddenKeys(value: unknown, pointer = ""): string[] {
  if (value === null || typeof value !== "object") return [];
  const found: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const at = `${pointer}/${key}`;
    if (!Array.isArray(value) && (FORBIDDEN_CHART_KEYS as readonly string[]).includes(key)) found.push(at);
    found.push(...forbiddenKeys(child, at));
  }
  return found;
}

/** Reads every view file. Invalid views are reported and left out. */
export function readViews(
  files: ReadonlyMap<VaultPath, string>,
  schemas: SchemaSet,
  sources: ViewSources,
  issues: DataIssue[],
): ViewRecord[] {
  const views: ViewRecord[] = [];
  const schema = schemas.framework.get("view");
  for (const [path, text] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const name = VIEW_FILE.exec(path)?.[1];
    if (name === undefined) continue;
    const parsed = parseYamlMapping(text);
    if (!parsed.ok) {
      issues.push(issue("view.invalid", path, parsed.message, { line: parsed.line }));
      continue;
    }
    if (schema === undefined) {
      issues.push(issue("view.invalid", path, "Framework schema .lares/schemas/framework/view.schema.json is missing"));
      continue;
    }
    const violations = schema.validate(parsed.value);
    const forbidden = forbiddenKeys(parsed.value["chart"], "/chart");
    for (const v of violations) issues.push(issue("view.invalid", path, `${v.pointer || "/"}: ${v.message}`));
    for (const at of forbidden) {
      issues.push(
        issue("view.invalid", path, `${at}: not allowed in a chart (Lares supplies the data; no loading or links)`),
      );
    }
    if (violations.length > 0 || forbidden.length > 0) continue;
    const view = parsed.value as unknown as Omit<ViewRecord, "name" | "path" | "kind">;
    const kind = VIEW_KINDS.find((k) => view[k] !== undefined) ?? "chart";
    const source = view.source;
    const folder = "notes" in source ? noteFolder(source.notes.path) : "";
    if (folder === null) {
      issues.push(
        issue("view.invalid", path, "/source/notes/path: must be a folder inside the vault, such as areas/work/"),
      );
      continue;
    }
    const exists =
      "dataset" in source
        ? sources.datasets.has(source.dataset)
        : "registry" in source
          ? sources.registries.some((r) => r.schema === source.registry)
          : schemas.types.has(source.notes.type);
    if (!exists) {
      const what =
        "dataset" in source
          ? `dataset "${source.dataset}"`
          : "registry" in source
            ? `registry "${source.registry}"`
            : `note type "${source.notes.type}"`;
      issues.push(issue("view.unknown-source", path, `The view's source ${what} does not exist in this vault`));
      continue;
    }
    // Table, stat and board views name fields; each must exist in the source.
    let known: readonly string[] | null;
    if ("dataset" in source) {
      known = sources.datasets.get(source.dataset)?.resource.schema.fields.map((f) => f.name) ?? [];
    } else if ("registry" in source) {
      known = sources.registries.find((r) => r.schema === source.registry)?.headers ?? [];
    } else {
      // A note type has no fixed columns: its schema's properties, the title and path, and what its notes have.
      const rows = noteRecords(sources.notes, source.notes);
      const properties = schemas.types.get(source.notes.type)?.source["properties"];
      const declared = properties !== null && typeof properties === "object" ? Object.keys(properties) : [];
      known = noteFieldNames(rows, declared);
    }
    const unknown = viewFields(view).filter((f) => !known.includes(f));
    if (unknown.length > 0) {
      issues.push(
        issue(
          "view.unknown-field",
          path,
          `The view names ${unknown.length === 1 ? "a field" : "fields"} its source doesn't have: ${unknown.join(", ")}`,
        ),
      );
      continue;
    }
    views.push({ name, path, ...view, kind });
  }
  return views;
}

export type ChartRow = Record<string, string | number | boolean | null>;

/**
 * The source's valid rows as chart data. Numbers become JavaScript numbers for display only; the exact
 * decimals stay in the data views and in `derived/`. Absent values are null. Invalid rows are left out.
 */
export function viewRows(view: ViewRecord, sources: ViewSources): ChartRow[] {
  const source = view.source;
  if ("notes" in source) return noteRecords(sources.notes, source.notes).map((r) => scalarRow(r.values));
  if ("dataset" in source) {
    const dataset = sources.datasets.get(source.dataset);
    if (dataset === undefined || dataset.rows === null) return [];
    const fields = dataset.resource.schema.fields;
    return dataset.rows.map((row) => {
      const out: ChartRow = {};
      for (const field of fields) {
        const v = row.values.get(field.name);
        out[field.name] =
          v === undefined
            ? null
            : v.type === "integer" || v.type === "number"
              ? Number(v.key)
              : v.type === "boolean"
                ? v.value
                : v.key;
      }
      return out;
    });
  }
  const registry = sources.registries.find((r) => r.schema === source.registry);
  if (registry === undefined) return [];
  return registry.rows.map((row) => {
    const out: ChartRow = {};
    for (const header of registry.headers) out[header] = row.cells[header] ?? null;
    return out;
  });
}

/** A source row with where it lives, for tables and boards whose rows open a detail sheet. */
export interface ViewRecordRow {
  readonly path: VaultPath;
  readonly line: number;
  readonly values: ViewRow;
}

/** The source's valid rows with their file and line (same values as `viewRows`). */
export function viewRecords(view: ViewRecord, sources: ViewSources): ViewRecordRow[] {
  const source = view.source;
  // A typed note keeps its lists; its record is the note itself (line 1).
  if ("notes" in source) return noteRecords(sources.notes, source.notes);
  const values = viewRows(view, sources);
  if ("dataset" in source) {
    const dataset = sources.datasets.get(source.dataset);
    return (dataset?.rows ?? []).map((row, i) => ({
      path: dataset?.path ?? ("" as VaultPath),
      line: row.line,
      values: values[i] ?? {},
    }));
  }
  const registry = sources.registries.find((r) => r.schema === source.registry);
  return (registry?.rows ?? []).map((row, i) => ({
    path: registry?.path ?? ("" as VaultPath),
    line: row.line,
    values: values[i] ?? {},
  }));
}
