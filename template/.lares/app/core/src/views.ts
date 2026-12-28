/**
 * Declarative dashboard views (LARES-042, LARES-064): `.lares/views/<name>.view.yaml`, one view over one
 * dataset, registry or typed-note collection: a Vega-Lite chart, a table, stat tiles or a board (ADR 0019). Specified in spec/views.md; validated against `.lares/schemas/framework/view.schema.json`.
 * Charts never load data or navigate: `url`, `href`, `loader`, `data` and `datasets` are refused anywhere in
 * the chart, and Lares supplies the rows.
 */
import { isValidDate } from "./dates.ts";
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
  /**
   * The registry schemas, to leave out the rows doctor rejects. A snapshot has them; without them registry rows are
   * not checked (every row counts as valid).
   */
  readonly schemas?: Pick<SchemaSet, "registries">;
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

export type StatAggregate = "count" | "sum" | "average" | "min" | "max" | "latest" | "per-month";
export const STAT_AGGREGATES: readonly StatAggregate[] = [
  "count",
  "sum",
  "average",
  "min",
  "max",
  "latest",
  "per-month",
];
/** A tile's accent colour: a chart palette token, or muted (v0.6.0). */
export type StatTone = "chart-1" | "chart-2" | "chart-3" | "chart-4" | "chart-5" | "chart-6" | "muted";
export const STAT_TONES: readonly StatTone[] = [
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "muted",
];
/** The most tiles a stat view holds. */
export const MAX_STAT_TILES = 8;
/** The longest view badge, in characters. */
export const MAX_VIEW_BADGE = 32;

export interface StatTile {
  readonly label: string;
  readonly aggregate: StatAggregate;
  readonly field?: string;
  /**
   * For `latest`: the field that orders rows. For `per-month`: the date field that places rows in months. Both
   * default to the period field.
   */
  readonly by?: string;
  readonly filter?: readonly FilterCondition[];
  readonly format?: ValueFormat;
  readonly currency?: string;
  readonly compare?: "previous";
  /** With a period: "current" (default) counts the current period only, "all" every row. */
  readonly period?: "current" | "all";
  /** `per-month` only: the first day counted (ISO date), or "first" (default): the first dated row with a value. */
  readonly since?: string;
  /** `per-month` only: "today" (default) counts up to the month holding today, "latest" up to the latest row's. */
  readonly until?: "today" | "latest";
  readonly tone?: StatTone;
  /** The view's main tile; at most one per view. */
  readonly headline?: boolean;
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
  /** A short plain-text label beside the title (v0.6.0), at most 32 characters. */
  readonly badge?: string;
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
  const withSchemas: ViewSources = { ...sources, schemas };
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
    const statProblems = view.stat !== undefined ? statSpecProblems(view.stat) : [];
    for (const p of statProblems) issues.push(issue("view.invalid", path, p));
    if (statProblems.length > 0) continue;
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
          ? registryFiles(withSchemas, source.registry).length > 0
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
      // Every file of the schema counts: `loops.md` at the root and one in an area are one source.
      known = [...new Set(registryFiles(withSchemas, source.registry).flatMap((r) => r.headers))];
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
    if (view.stat !== undefined && "dataset" in source) {
      const typed = statFieldTypeProblems(
        view.stat,
        sources.datasets.get(source.dataset)?.resource.schema.fields ?? [],
      );
      for (const p of typed) issues.push(issue("view.invalid", path, p));
      if (typed.length > 0) continue;
    }
    views.push({ name, path, ...view, kind });
  }
  return views;
}

/**
 * What the view schema can't say about a stat view: at most one headline tile, and a `per-month` tile's needs
 * (a numeric field, a date field, a real start date, no current-period crop or comparison). Messages carry pointers.
 */
export function statSpecProblems(stat: StatSpec): string[] {
  const problems: string[] = [];
  const headlines = stat.tiles.flatMap((t, i) => (t.headline === true ? [i] : []));
  if (headlines.length > 1) {
    problems.push(`/stat/tiles: at most one tile may be the headline (tiles ${headlines.join(", ")} are)`);
  }
  stat.tiles.forEach((tile, i) => {
    const at = `/stat/tiles/${i}`;
    if (tile.aggregate !== "per-month") {
      for (const key of ["since", "until"] as const) {
        if (tile[key] !== undefined) problems.push(`${at}/${key}: only a per-month tile has ${key}`);
      }
      return;
    }
    if (tile.field === undefined) problems.push(`${at}: a per-month tile needs field (the numbers to add up)`);
    if (tile.by === undefined && stat.period === undefined) {
      problems.push(`${at}: a per-month tile needs by (a date field) or a stat period to place rows in months`);
    }
    if (tile.since !== undefined && tile.since !== "first" && !isValidDate(tile.since)) {
      problems.push(`${at}/since: "${tile.since}" is not a calendar date (YYYY-MM-DD) or first`);
    }
    if (tile.compare !== undefined) {
      problems.push(`${at}/compare: a per-month tile averages a range of months and has no previous period`);
    }
    if (tile.period === "current") {
      problems.push(`${at}/period: a per-month tile is not cut to the current period; leave period out or use all`);
    }
  });
  return problems;
}

/** A dataset declares field types: a `per-month` tile's field must be a number and its date field a date. */
function statFieldTypeProblems(
  stat: StatSpec,
  fields: readonly { readonly name: string; readonly type: string }[],
): string[] {
  const typeOf = (name: string) => fields.find((f) => f.name === name)?.type;
  const a = (type: string) => (/^[aeiou]/.test(type) ? `an ${type}` : `a ${type}`);
  const problems: string[] = [];
  stat.tiles.forEach((tile, i) => {
    if (tile.aggregate !== "per-month") return;
    const at = `/stat/tiles/${i}`;
    const field = tile.field !== undefined ? typeOf(tile.field) : undefined;
    if (field !== undefined && field !== "number" && field !== "integer") {
      problems.push(`${at}/field: "${tile.field}" is ${a(field)} field; per-month adds up a number or integer field`);
    }
    const byName = tile.by ?? stat.period?.field;
    const by = byName !== undefined ? typeOf(byName) : undefined;
    if (by !== undefined && by !== "date" && by !== "datetime") {
      problems.push(
        `${at}${tile.by !== undefined ? "/by" : ""}: "${byName}" is ${a(by)} field; per-month places rows by a date or datetime field`,
      );
    }
  });
  return problems;
}

export type ChartRow = Record<string, string | number | boolean | null>;

/** One registry file, checked as doctor checks it. */
export interface RegistryCheck {
  readonly registry: RegistryRecord;
  /**
   * False when the file can't be used as its schema says: the schema is missing, or a required column is (doctor's
   * `registry.missing-column`, and its rows are not checked). The rows are still raw data, but no view reads them.
   */
  readonly readable: boolean;
  /** Lines of the rows doctor rejects (`registry.row-invalid`, `registry.duplicate-id`), each row once. */
  readonly invalid: ReadonlySet<number>;
}

function requiredColumns(schema: { readonly source: Readonly<Record<string, unknown>> }): string[] {
  const required = schema.source["required"];
  return Array.isArray(required) ? required.filter((c): c is string => typeof c === "string") : [];
}

const UNCHECKED = {};
const checkCache = new WeakMap<
  readonly RegistryRecord[],
  WeakMap<object, ReadonlyMap<RegistryRecord, RegistryCheck>>
>();

/**
 * Every registry file with its readability and invalid rows, by the rules doctor reports them with (the schema, the
 * required columns, an id repeated within a schema across files, in file order). Without schemas nothing is checked.
 */
export function checkRegistries(
  sources: Pick<ViewSources, "registries" | "schemas">,
): ReadonlyMap<RegistryRecord, RegistryCheck> {
  const schemas = sources.schemas?.registries;
  const key = schemas ?? UNCHECKED;
  const cached = checkCache.get(sources.registries)?.get(key);
  if (cached !== undefined) return cached;
  const checks = new Map<RegistryRecord, RegistryCheck>();
  const ids = new Set<string>();
  for (const registry of sources.registries) {
    const invalid = new Set<number>();
    if (schemas === undefined) {
      checks.set(registry, { registry, readable: true, invalid });
      continue;
    }
    const schema = schemas.get(registry.schema);
    const readable =
      schema !== undefined && requiredColumns(schema).every((column) => registry.headers.includes(column));
    for (const row of registry.rows) {
      if (schema !== undefined && readable && schema.validate(row.cells).length > 0) invalid.add(row.line);
      const id = row.cells["id"];
      if (!id) continue;
      const seen = JSON.stringify([registry.schema, id]);
      if (ids.has(seen)) invalid.add(row.line);
      else ids.add(seen);
    }
    checks.set(registry, { registry, readable, invalid });
  }
  const bySchemas = checkCache.get(sources.registries) ?? new WeakMap();
  bySchemas.set(key, checks);
  checkCache.set(sources.registries, bySchemas);
  return checks;
}

/** Every file of a registry schema, in vault order: `loops.md` at the root and one in an area are one source. */
function registryFiles(sources: ViewSources, schema: string): RegistryRecord[] {
  return sources.registries.filter((r) => r.schema === schema);
}

/** A number as written in a Markdown cell: no leading zeros (an id like `007` stays text), no thousands separator. */
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * The columns of a registry that hold numbers: every filled cell of the valid rows is a plain number, and the schema
 * doesn't declare the column as text (a string type, an enum, a format or a pattern).
 */
function numberColumns(
  headers: readonly string[],
  rows: readonly { readonly cells: Readonly<Record<string, string>> }[],
  schema: { readonly source: Readonly<Record<string, unknown>> } | undefined,
): ReadonlySet<string> {
  const properties = schema?.source["properties"];
  const declared = (name: string): Record<string, unknown> | undefined => {
    if (properties === null || typeof properties !== "object") return undefined;
    const p = (properties as Record<string, unknown>)[name];
    return p !== null && typeof p === "object" ? (p as Record<string, unknown>) : undefined;
  };
  const text = (name: string) => {
    const p = declared(name);
    return p !== undefined && (p["type"] === "string" || "enum" in p || "format" in p || "pattern" in p);
  };
  const numeric = new Set<string>();
  for (const header of headers) {
    if (text(header)) continue;
    const filled = rows.map((r) => r.cells[header]).filter((c): c is string => c !== undefined && c !== "");
    if (filled.length > 0 && filled.every((c) => PLAIN_NUMBER.test(c))) numeric.add(header);
  }
  return numeric;
}

/** The valid rows of every readable file of the view's registry, each with its own file and line. */
function registryRecords(schema: string, sources: ViewSources): ViewRecordRow[] {
  const checks = checkRegistries(sources);
  const files = registryFiles(sources, schema).flatMap((registry) => {
    const check = checks.get(registry);
    if (check === undefined || !check.readable) return [];
    return [{ registry, rows: registry.rows.filter((row) => !check.invalid.has(row.line)) }];
  });
  const headers = [...new Set(files.flatMap((f) => f.registry.headers))];
  const numbers = numberColumns(
    headers,
    files.flatMap((f) => f.rows),
    sources.schemas?.registries.get(schema),
  );
  return files.flatMap(({ registry, rows }) =>
    rows.map((row) => {
      const values: ChartRow = {};
      for (const header of headers) {
        const cell = row.cells[header];
        values[header] = cell === undefined || cell === "" ? null : numbers.has(header) ? Number(cell) : cell;
      }
      return { path: registry.path, line: row.line, values };
    }),
  );
}

/**
 * The source's valid rows as chart data. Numbers become JavaScript numbers for display only; the exact
 * decimals stay in the data views and in `derived/`. A registry's cells that are all plain numbers become numbers
 * too. Absent values are null. Invalid rows are left out, and so is a file that can't be read (`viewSourceHealth`).
 */
export function viewRows(view: ViewRecord, sources: ViewSources): ChartRow[] {
  const source = view.source;
  if ("notes" in source) return noteRecords(sources.notes, source.notes).map((r) => scalarRow(r.values));
  if ("registry" in source) return registryRecords(source.registry, sources).map((r) => r.values as ChartRow);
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
  if ("registry" in source) return registryRecords(source.registry, sources);
  const values = viewRows(view, sources);
  const dataset = sources.datasets.get(source.dataset);
  return (dataset?.rows ?? []).map((row, i) => ({
    path: dataset?.path ?? ("" as VaultPath),
    line: row.line,
    values: values[i] ?? {},
  }));
}

/** What a view's source leaves out, so the view can say so instead of looking empty or complete. */
export interface ViewSourceHealth {
  /** Files of the source that can't be read as their schema says; none of their rows are in the view. */
  readonly unreadable: readonly VaultPath[];
  /** Rows left out because doctor rejects them, each row counted once however many problems it has. */
  readonly skipped: number;
}

/**
 * Why a view may show fewer rows than its files hold. Typed notes report nothing: a note the privacy rules withhold
 * is never counted, so a count can't reveal one.
 */
export function viewSourceHealth(view: Pick<ViewRecord, "source">, sources: ViewSources): ViewSourceHealth {
  const source = view.source;
  if ("notes" in source) return { unreadable: [], skipped: 0 };
  if ("dataset" in source) {
    const dataset = sources.datasets.get(source.dataset);
    if (dataset === undefined) return { unreadable: [], skipped: 0 };
    return dataset.rows === null
      ? { unreadable: [dataset.path], skipped: 0 }
      : { unreadable: [], skipped: dataset.invalidRows.length };
  }
  const checks = checkRegistries(sources);
  const unreadable: VaultPath[] = [];
  let skipped = 0;
  for (const registry of registryFiles(sources, source.registry)) {
    const check = checks.get(registry);
    if (check === undefined) continue;
    if (check.readable) skipped += check.invalid.size;
    else unreadable.push(registry.path);
  }
  return { unreadable, skipped };
}
