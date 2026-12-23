/**
 * Declarative import mappings (LARES-050, spec/finance-ledger.md "Imports", ADR 0015 amendment). A mapping is
 * data: which columns of a bank's CSV export become which fields of an import-target dataset. This engine is
 * the only code that interprets one. Pure: the caller decodes the file (per `input.encoding`) and supplies the
 * hash function, and writes nothing until the preview has no errors.
 */
import { formatCsvRecord, parseCsv } from "./csv.ts";
import { formatDecimal, parseDecimal } from "./decimal.ts";
import { compileJsonSchema } from "./json-schema.ts";
import { castValue, type DatasetResource } from "./table-schema.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD.MM.YYYY", "DD-MM-YYYY"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export const ENCODINGS = ["utf-8", "windows-1252"] as const;

export interface ColumnSpec {
  readonly column?: string;
  readonly format?: DateFormat;
  readonly decimal?: string;
  readonly thousands?: string;
  readonly debit?: string;
  readonly credit?: string;
}

export interface ImportMapping {
  readonly name: string;
  readonly target: string;
  readonly account?: string;
  readonly input: { readonly encoding: (typeof ENCODINGS)[number]; readonly delimiter: string; readonly skip: number };
  readonly columns: Readonly<Record<string, ColumnSpec>>;
  readonly dedupe: readonly string[];
}

const SLUG = "^[a-z0-9]+(-[a-z0-9]+)*$";
const MAPPING_SCHEMA = {
  type: "object",
  required: ["name", "target", "input", "columns", "dedupe"],
  additionalProperties: false,
  properties: {
    name: { type: "string", pattern: SLUG },
    target: { type: "string", minLength: 1 },
    account: { type: "string", minLength: 1 },
    input: {
      type: "object",
      required: ["encoding", "delimiter"],
      additionalProperties: false,
      properties: {
        encoding: { enum: ENCODINGS },
        delimiter: { type: "string", minLength: 1, maxLength: 1 },
        skip: { type: "integer", minimum: 0 },
      },
    },
    columns: {
      type: "object",
      minProperties: 1,
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: {
          column: { type: "string", minLength: 1 },
          format: { enum: DATE_FORMATS },
          decimal: { enum: [".", ","] },
          thousands: { enum: [".", ",", " ", "'"] },
          debit: { type: "string", minLength: 1 },
          credit: { type: "string", minLength: 1 },
        },
      },
    },
    dedupe: { type: "array", minItems: 1, items: { type: "string" } },
  },
} as const;

let mappingValidator: ReturnType<typeof compileJsonSchema> | null = null;

/** Parses and validates a `*.mapping.yaml` file's shape (not yet against its target). */
export function parseMapping(text: string): { mapping: ImportMapping | null; problems: string[] } {
  const parsed = parseYamlMapping(text);
  if (!parsed.ok)
    return { mapping: null, problems: [`${parsed.message}${parsed.line ? ` (line ${parsed.line})` : ""}`] };
  mappingValidator ??= compileJsonSchema(MAPPING_SCHEMA);
  if (!mappingValidator.ok) throw new Error(`Internal mapping schema is invalid: ${mappingValidator.message}`);
  const violations = mappingValidator.schema.validate(parsed.value);
  if (violations.length > 0) {
    return { mapping: null, problems: violations.map((v) => `${v.pointer || "/"}: ${v.message}`) };
  }
  const raw = parsed.value as unknown as Omit<ImportMapping, "input"> & {
    input: Omit<ImportMapping["input"], "skip"> & { skip?: number };
  };
  const problems: string[] = [];
  if (raw.input.delimiter === '"') problems.push("input.delimiter can't be \"");
  for (const [field, spec] of Object.entries(raw.columns)) {
    const split = spec.debit !== undefined || spec.credit !== undefined;
    if (split && (spec.debit === undefined || spec.credit === undefined || spec.column !== undefined)) {
      problems.push(`columns.${field}: debit and credit go together, without column`);
    }
    if (!split && spec.column === undefined) problems.push(`columns.${field}: needs column (or debit and credit)`);
    if (spec.decimal !== undefined && spec.decimal === spec.thousands) {
      problems.push(`columns.${field}: decimal and thousands separators must differ`);
    }
  }
  if (problems.length > 0) return { mapping: null, problems };
  return { mapping: { ...raw, input: { ...raw.input, skip: raw.input.skip ?? 0 } }, problems: [] };
}

/** Checks a mapping against its target dataset: every field it fills exists, has the right spec, and no required field is left empty. */
export function checkMapping(mapping: ImportMapping, target: DatasetResource): string[] {
  const problems: string[] = [];
  const it = target.importTarget;
  if (it === null) return [`${target.name} is not an import target (lares:import)`];
  const fields = new Map(target.schema.fields.map((f) => [f.name, f]));
  const auto = new Set([it.key, it.source, ...(mapping.account !== undefined ? ["account"] : []), ...autoId(target)]);
  for (const [name, spec] of Object.entries(mapping.columns)) {
    const field = fields.get(name);
    if (field === undefined) {
      problems.push(`columns.${name}: ${target.name} has no such field`);
      continue;
    }
    if (auto.has(name)) problems.push(`columns.${name}: filled by the import itself`);
    if ((field.type === "date") !== (spec.format !== undefined)) {
      problems.push(
        `columns.${name}: ${field.type === "date" ? "a date field needs format" : "format is only for date fields"}`,
      );
    }
    if ((field.type === "number") !== (spec.decimal !== undefined)) {
      problems.push(
        `columns.${name}: ${field.type === "number" ? "a number field needs decimal" : "decimal is only for number fields"}`,
      );
    }
    if (spec.debit !== undefined && field.type !== "number")
      problems.push(`columns.${name}: debit and credit are only for number fields`);
  }
  if (mapping.account !== undefined && !fields.has("account"))
    problems.push(`account: ${target.name} has no account field`);
  for (const field of target.schema.fields) {
    const required = field.constraints?.required === true || target.schema.primaryKey.includes(field.name);
    if (required && !auto.has(field.name) && mapping.columns[field.name] === undefined) {
      problems.push(`${target.name}.${field.name} is required but the mapping doesn't fill it`);
    }
  }
  for (const name of mapping.dedupe) {
    if (mapping.columns[name] === undefined && !(name === "account" && mapping.account !== undefined)) {
      problems.push(`dedupe: "${name}" is not a mapped column`);
    }
  }
  return problems;
}

/** A single-field primary key the mapping doesn't fill gets `IMP-<12 hex of the dedupe key>`. */
function autoId(target: DatasetResource): string[] {
  const pk = target.schema.primaryKey;
  return pk.length === 1 && pk[0] !== undefined ? [pk[0]] : [];
}

export interface ImportRow {
  /** 1-based line in the source file. */
  readonly line: number;
  readonly values: Readonly<Record<string, string>>;
}

export interface ImportResult {
  readonly rows: readonly ImportRow[];
  /** Lines whose row is already in the dataset (same dedupe key). */
  readonly duplicates: readonly number[];
  /** Rows that failed to parse. Nothing may be written while there is any. */
  readonly errors: readonly { readonly line: number; readonly message: string }[];
}

function toIsoDate(value: string, format: DateFormat): string | null {
  const v = value.trim();
  const parts = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(v);
  if (parts === null) return null;
  const [, a = "", b = "", c = ""] = parts;
  const sep = v.replace(/\d/g, "")[0];
  const expected: Record<DateFormat, string> = {
    "DD/MM/YYYY": "/",
    "MM/DD/YYYY": "/",
    "YYYY-MM-DD": "-",
    "DD.MM.YYYY": ".",
    "DD-MM-YYYY": "-",
  };
  if (sep !== expected[format]) return null;
  const [y, m, d] = format === "YYYY-MM-DD" ? [a, b, c] : format === "MM/DD/YYYY" ? [c, a, b] : [c, b, a];
  if (y.length !== 4) return null;
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return castValue("date", iso) === null ? null : iso;
}

function toDecimal(value: string, spec: ColumnSpec): string | null {
  let v = value.trim().replace(/\s+/g, spec.thousands === " " ? "" : " ");
  if (v === "") return null;
  if (spec.thousands !== undefined) v = v.split(spec.thousands).join("");
  if (spec.decimal === ",") v = v.replace(",", ".");
  if (v.includes(",") || v.includes(" ")) return null;
  if (parseDecimal(v) === null) return null;
  // As written (exact, trailing zeros kept: "-58.30"), without a "+" and with a leading zero.
  return v.replace(/^\+/, "").replace(/^(-?)\./, "$10.");
}

function negate(decimal: string): string {
  return decimal.startsWith("-") ? decimal.slice(1) : decimal === "0" ? "0" : `-${decimal}`;
}

/**
 * Runs a mapping over a decoded export. `existingKeys` are the dedupe keys already in the target; `hash` is
 * SHA-256 (hex) supplied by the caller. Rows keep the file's order.
 */
export function runMapping(options: {
  readonly mapping: ImportMapping;
  readonly target: DatasetResource;
  readonly text: string;
  readonly sourcePath: string;
  readonly existingKeys: ReadonlySet<string>;
  readonly hash: (text: string) => string;
}): ImportResult {
  const { mapping, target, sourcePath, hash } = options;
  const it = target.importTarget;
  if (it === null)
    return { rows: [], duplicates: [], errors: [{ line: 0, message: `${target.name} is not an import target` }] };
  const lines = options.text.replace(/\r\n?/g, "\n").split("\n");
  const skip = mapping.input.skip;
  const parsed = parseCsv(lines.slice(skip).join("\n"), mapping.input.delimiter);
  if (!parsed.ok) return { rows: [], duplicates: [], errors: [{ line: parsed.line + skip, message: parsed.message }] };
  const [header, ...records] = parsed.records;
  if (header === undefined) return { rows: [], duplicates: [], errors: [{ line: skip + 1, message: "No header row" }] };
  const index = new Map(header.fields.map((name, i) => [name.trim(), i]));
  const missing = Object.values(mapping.columns)
    .flatMap((s) => [s.column, s.debit, s.credit])
    .filter((c): c is string => c !== undefined && !index.has(c));
  if (missing.length > 0) {
    return {
      rows: [],
      duplicates: [],
      errors: [
        { line: header.line + skip, message: `The header has no column ${missing.map((m) => `"${m}"`).join(", ")}` },
      ],
    };
  }
  const types = new Map(target.schema.fields.map((f) => [f.name, f.type]));
  const rows: ImportRow[] = [];
  const duplicates: number[] = [];
  const errors: { line: number; message: string }[] = [];
  const seen = new Map<string, number>();
  for (const record of records) {
    const line = record.line + skip;
    const cell = (column: string) => record.fields[index.get(column) ?? -1] ?? "";
    if (record.fields.length !== header.fields.length) {
      errors.push({ line, message: `${record.fields.length} fields, the header has ${header.fields.length}` });
      continue;
    }
    const values: Record<string, string> = Object.fromEntries(target.schema.fields.map((f) => [f.name, ""]));
    const problems: string[] = [];
    for (const [field, spec] of Object.entries(mapping.columns)) {
      const type = types.get(field);
      if (spec.debit !== undefined && spec.credit !== undefined) {
        const debit = cell(spec.debit).trim();
        const credit = cell(spec.credit).trim();
        const d = debit === "" ? null : toDecimal(debit, spec);
        const c = credit === "" ? null : toDecimal(credit, spec);
        if ((debit !== "" && d === null) || (credit !== "" && c === null)) {
          problems.push(`${field}: "${debit || credit}" is not a number`);
        } else if ((d === null) === (c === null)) {
          problems.push(`${field}: needs exactly one of "${spec.debit}" and "${spec.credit}"`);
        } else {
          values[field] = d !== null ? negate(d.replace(/^-/, "")) : (c as string).replace(/^-/, "");
        }
        continue;
      }
      const raw = cell(spec.column ?? "");
      if (type === "date") {
        const iso = toIsoDate(raw, spec.format as DateFormat);
        if (iso === null) problems.push(`${field}: "${raw}" is not a ${spec.format} date`);
        else values[field] = iso;
      } else if (type === "number") {
        const n = toDecimal(raw, spec);
        if (n === null) problems.push(`${field}: "${raw}" is not a number`);
        else values[field] = n;
      } else {
        values[field] = raw.trim();
      }
    }
    if (mapping.account !== undefined) values["account"] = mapping.account;
    if (problems.length > 0) {
      errors.push({ line, message: problems.join("; ") });
      continue;
    }
    // Numbers in canonical form, so "-3.2" and "-3.20" are the same row for dedupe.
    const canonical = (f: string) => {
      const v = values[f] ?? "";
      const n = types.get(f) === "number" ? parseDecimal(v) : null;
      return n === null ? v : formatDecimal(n);
    };
    const base = JSON.stringify([values["account"] ?? "", ...mapping.dedupe.map(canonical)]);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    const key = hash(JSON.stringify([base, occurrence]));
    if (options.existingKeys.has(key)) {
      duplicates.push(line);
      continue;
    }
    values[it.key] = key;
    values[it.source] = `${sourcePath}:${line}`;
    for (const id of autoId(target)) if (mapping.columns[id] === undefined) values[id] = `IMP-${key.slice(0, 12)}`;
    rows.push({ line, values });
  }
  return { rows, duplicates, errors };
}

/** Every target field an import with this mapping writes: the mapped ones and those the import fills itself. */
export function importedFields(mapping: ImportMapping, target: DatasetResource): string[] {
  const it = target.importTarget;
  return [
    ...new Set([
      ...Object.keys(mapping.columns),
      ...(mapping.account !== undefined ? ["account"] : []),
      ...(it !== null ? [it.key, it.source] : []),
      ...autoId(target),
    ]),
  ];
}

/** The CSV text to append for these rows, in the order of the target file's header. */
export function formatRows(header: readonly string[], rows: readonly ImportRow[]): string {
  return rows.map((r) => `${formatCsvRecord(header.map((h) => r.values[h] ?? ""))}\n`).join("");
}
