/**
 * The Lares subset of Frictionless Tabular Data Resources and Table Schema (ADR 0008).
 * Specified in spec/contract.md. Anything outside the subset is rejected as `schema.invalid`
 * rather than silently ignored.
 */

import { AGENDA_KEY, type AgendaSource, type FieldShape, readAnnotation } from "./agenda-annotation.ts";
import { isValidDate, isValidDateTime, isValidYear, isValidYearMonth } from "./dates.ts";
import { compareDecimal, type Decimal, formatDecimal, parseDecimal } from "./decimal.ts";
import { type CompiledSchema, compileJsonSchema } from "./json-schema.ts";

export const FIELD_TYPES = ["string", "integer", "number", "boolean", "date", "datetime", "year", "yearmonth"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface FieldConstraints {
  readonly required?: boolean;
  readonly unique?: boolean;
  readonly enum?: readonly string[];
  readonly pattern?: string;
  readonly minimum?: string | number;
  readonly maximum?: string | number;
  readonly minLength?: number;
  readonly maxLength?: number;
}

export interface FieldDescriptor {
  readonly name: string;
  readonly type: FieldType;
  readonly title?: string;
  readonly description?: string;
  readonly constraints?: FieldConstraints;
  /** The agenda annotation (spec/contract.md), validated into `DatasetResource.agenda`. */
  readonly "lares:agenda"?: unknown;
  /** References to rows of other datasets (`<dataset>:<key>`, space-separated), checked by doctor. */
  readonly "lares:links"?: true;
}

export const LINKS_KEY = "lares:links";
export const IMPORT_KEY = "lares:import";
export const OPTIONAL_KEY = "lares:optional";

/** A dataset `lares import` may append to (spec/finance-ledger.md, Imports). */
export interface ImportTarget {
  /** The field that stores each row's dedupe key. */
  readonly key: string;
  /** The field that stores where the row came from. */
  readonly source: string;
}

export interface ForeignKey {
  readonly fields: readonly string[];
  /** `resource: ""` is a self-reference. */
  readonly reference: { readonly resource: string; readonly fields: readonly string[] };
}

export interface TableSchema {
  readonly fields: readonly FieldDescriptor[];
  readonly primaryKey: readonly string[];
  readonly foreignKeys: readonly ForeignKey[];
  readonly missingValues: readonly string[];
}

export interface DatasetResource {
  readonly name: string;
  readonly path: string;
  readonly title?: string;
  readonly description?: string;
  readonly schema: TableSchema;
  /** Annotated agenda fields (empty when none). */
  readonly agenda: readonly AgendaSource[];
  /** Fields annotated `lares:links` (empty when none). */
  readonly links: readonly string[];
  /** Set when the descriptor marks the dataset as an import target. */
  readonly importTarget: ImportTarget | null;
  /** The descriptor says the file may not exist (`lares:optional`): no file means no rows. */
  readonly optional: boolean;
}

/** `<module>.<name>` for a module's dataset, or `<name>` for a vault-owned one (core's or the user's). */
const NAME = "^([a-z0-9]+(-[a-z0-9]+)*\\.)?[a-z0-9]+(-[a-z0-9]+)*$";
const stringOrList = {
  oneOf: [
    { type: "string", minLength: 1 },
    { type: "array", items: { type: "string" }, minItems: 1 },
  ],
};
const bound = { type: ["string", "number"] };

/** JSON Schema of the supported resource descriptor. Unknown keys are rejected. */
export const RESOURCE_DESCRIPTOR_SCHEMA = {
  type: "object",
  required: ["name", "path", "schema"],
  additionalProperties: false,
  properties: {
    name: { type: "string", pattern: NAME },
    path: { type: "string", minLength: 1 },
    title: { type: "string" },
    description: { type: "string" },
    [OPTIONAL_KEY]: { const: true },
    [IMPORT_KEY]: {
      type: "object",
      required: ["key", "source"],
      additionalProperties: false,
      properties: { key: { type: "string", minLength: 1 }, source: { type: "string", minLength: 1 } },
    },
    schema: {
      type: "object",
      required: ["fields"],
      additionalProperties: false,
      properties: {
        fields: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["name", "type"],
            additionalProperties: false,
            properties: {
              name: { type: "string", minLength: 1 },
              type: { enum: FIELD_TYPES },
              title: { type: "string" },
              description: { type: "string" },
              [AGENDA_KEY]: {},
              [LINKS_KEY]: { const: true },
              constraints: {
                type: "object",
                additionalProperties: false,
                properties: {
                  required: { type: "boolean" },
                  unique: { type: "boolean" },
                  enum: { type: "array", items: { type: "string" }, minItems: 1 },
                  pattern: { type: "string" },
                  minimum: bound,
                  maximum: bound,
                  minLength: { type: "integer", minimum: 0 },
                  maxLength: { type: "integer", minimum: 0 },
                },
              },
            },
          },
        },
        primaryKey: stringOrList,
        foreignKeys: {
          type: "array",
          items: {
            type: "object",
            required: ["fields", "reference"],
            additionalProperties: false,
            properties: {
              fields: stringOrList,
              reference: {
                type: "object",
                required: ["resource", "fields"],
                additionalProperties: false,
                properties: { resource: { type: "string" }, fields: stringOrList },
              },
            },
          },
        },
        missingValues: { type: "array", items: { type: "string" } },
      },
    },
  },
} as const;

let descriptorValidator: CompiledSchema | null = null;

function asList(value: string | readonly string[] | undefined): readonly string[] {
  if (value === undefined) return [];
  return typeof value === "string" ? [value] : value;
}

interface RawResource {
  name: string;
  path: string;
  title?: string;
  description?: string;
  "lares:import"?: { key: string; source: string };
  "lares:optional"?: true;
  schema: {
    fields: FieldDescriptor[];
    primaryKey?: string | string[];
    foreignKeys?: { fields: string | string[]; reference: { resource: string; fields: string | string[] } }[];
    missingValues?: string[];
  };
}

/**
 * Validates and normalizes a resource descriptor. Returns problems as plain messages; the caller
 * reports them as `schema.invalid` on the descriptor file.
 */
export function parseResourceDescriptor(value: unknown): { resource: DatasetResource | null; problems: string[] } {
  if (descriptorValidator === null) {
    const compiled = compileJsonSchema(RESOURCE_DESCRIPTOR_SCHEMA);
    if (!compiled.ok) throw new Error(`Internal descriptor schema is invalid: ${compiled.message}`);
    descriptorValidator = compiled.schema;
  }
  const violations = descriptorValidator.validate(value);
  if (violations.length > 0) {
    return { resource: null, problems: violations.map((v) => `${v.pointer || "/"}: ${v.message}`) };
  }
  const raw = value as RawResource;
  const problems: string[] = [];
  const names = raw.schema.fields.map((field) => field.name);
  const nameSet = new Set(names);
  if (nameSet.size !== names.length) problems.push("Field names must be unique");

  for (const field of raw.schema.fields) {
    const c = field.constraints;
    if (c === undefined) continue;
    if (c.pattern !== undefined) {
      try {
        new RegExp(c.pattern, "u");
      } catch {
        problems.push(`Field "${field.name}": invalid pattern`);
      }
    }
    for (const key of ["minimum", "maximum"] as const) {
      const bound = c[key];
      if (bound !== undefined && castValue(field.type, String(bound)) === null) {
        problems.push(`Field "${field.name}": ${key} is not a valid ${field.type}`);
      }
    }
    if ((c.minimum !== undefined || c.maximum !== undefined) && (field.type === "string" || field.type === "boolean")) {
      problems.push(`Field "${field.name}": minimum/maximum do not apply to ${field.type}`);
    }
  }

  const shapes = new Map<string, FieldShape>(
    raw.schema.fields.map((f) => [
      f.name,
      f.type === "date" || f.type === "datetime"
        ? { kind: f.type }
        : f.type === "string"
          ? {
              kind: "string",
              ...(f.constraints?.enum !== undefined ? { enum: f.constraints.enum } : {}),
              ...(f.constraints?.pattern !== undefined ? { pattern: f.constraints.pattern } : {}),
            }
          : { kind: "other" },
    ]),
  );
  const agenda: AgendaSource[] = [];
  for (const field of raw.schema.fields) {
    if (field[AGENDA_KEY] === undefined) continue;
    const { source, problems: found } = readAnnotation(field.name, field[AGENDA_KEY], (n) => shapes.get(n));
    problems.push(...found);
    if (source !== null) agenda.push(source);
  }

  const links = raw.schema.fields.filter((f) => f[LINKS_KEY] === true).map((f) => f.name);
  for (const field of raw.schema.fields) {
    if (field[LINKS_KEY] === true && field.type !== "string") {
      problems.push(`Field "${field.name}": ${LINKS_KEY} is only allowed on a string field`);
    }
  }
  const rawImport = raw[IMPORT_KEY];
  if (rawImport !== undefined) {
    for (const role of ["key", "source"] as const) {
      const declared = raw.schema.fields.find((f) => f.name === rawImport[role]);
      if (declared === undefined) problems.push(`${IMPORT_KEY}.${role}: "${rawImport[role]}" is not a declared field`);
      else if (declared.type !== "string")
        problems.push(`${IMPORT_KEY}.${role}: "${rawImport[role]}" must be a string field`);
    }
  }

  const primaryKey = asList(raw.schema.primaryKey);
  for (const key of primaryKey) if (!nameSet.has(key)) problems.push(`primaryKey field "${key}" is not declared`);

  const foreignKeys: ForeignKey[] = (raw.schema.foreignKeys ?? []).map((fk) => ({
    fields: asList(fk.fields),
    reference: { resource: fk.reference.resource, fields: asList(fk.reference.fields) },
  }));
  for (const fk of foreignKeys) {
    for (const key of fk.fields) if (!nameSet.has(key)) problems.push(`foreignKey field "${key}" is not declared`);
    if (fk.fields.length !== fk.reference.fields.length)
      problems.push("foreignKey fields and reference fields differ in length");
  }

  if (problems.length > 0) return { resource: null, problems };
  return {
    resource: {
      name: raw.name,
      path: raw.path,
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      ...(raw.description !== undefined ? { description: raw.description } : {}),
      schema: { fields: raw.schema.fields, primaryKey, foreignKeys, missingValues: raw.schema.missingValues ?? [""] },
      agenda,
      links,
      importTarget: rawImport === undefined ? null : { key: rawImport.key, source: rawImport.source },
      optional: raw[OPTIONAL_KEY] === true,
    },
    problems: [],
  };
}

/** A cast cell value. Comparable values are normalized so equal values have equal `key`s. */
export type CellValue =
  | { readonly type: "string"; readonly value: string; readonly key: string }
  | { readonly type: "boolean"; readonly value: boolean; readonly key: string }
  | { readonly type: "integer" | "number"; readonly value: Decimal; readonly key: string }
  | { readonly type: "date" | "datetime" | "year" | "yearmonth"; readonly value: string; readonly key: string };

const INTEGER = /^[+-]?\d+$/;
const TRUE_VALUES = new Set(["true", "True", "TRUE", "1"]);
const FALSE_VALUES = new Set(["false", "False", "FALSE", "0"]);

/** Casts a raw CSV string to its field type; `null` when it is not a valid value of that type. */
export function castValue(type: FieldType, raw: string): CellValue | null {
  switch (type) {
    case "string":
      return { type, value: raw, key: raw };
    case "integer":
    case "number": {
      if (type === "integer" && !INTEGER.test(raw)) return null;
      const decimal = parseDecimal(raw);
      return decimal === null ? null : { type, value: decimal, key: formatDecimal(decimal) };
    }
    case "boolean":
      if (TRUE_VALUES.has(raw)) return { type, value: true, key: "true" };
      if (FALSE_VALUES.has(raw)) return { type, value: false, key: "false" };
      return null;
    case "date":
      return isValidDate(raw) ? { type, value: raw, key: raw } : null;
    case "datetime":
      return isValidDateTime(raw) ? { type, value: raw, key: raw } : null;
    case "year":
      return isValidYear(raw) ? { type, value: raw, key: raw } : null;
    case "yearmonth":
      return isValidYearMonth(raw) ? { type, value: raw, key: raw } : null;
  }
}

/** Orders two values of the same comparable type. Dates compare lexically (ISO 8601). */
export function compareValues(a: CellValue, b: CellValue): number {
  if ((a.type === "integer" || a.type === "number") && (b.type === "integer" || b.type === "number")) {
    return compareDecimal(a.value, b.value);
  }
  return a.key === b.key ? 0 : a.key < b.key ? -1 : 1;
}

const patternCache = new Map<string, RegExp>();

/** Checks per-value constraints (not `required`/`unique`, which need row context). Returns messages. */
export function checkConstraints(field: FieldDescriptor, raw: string, value: CellValue): string[] {
  const c = field.constraints;
  if (c === undefined) return [];
  const problems: string[] = [];
  if (c.enum !== undefined) {
    const allowed = c.enum.map((option) => castValue(field.type, option)?.key);
    if (!allowed.includes(value.key)) problems.push(`"${raw}" is not one of: ${c.enum.join(", ")}`);
  }
  if (c.pattern !== undefined) {
    let regex = patternCache.get(c.pattern);
    if (regex === undefined) {
      regex = new RegExp(`^(?:${c.pattern})$`, "u");
      patternCache.set(c.pattern, regex);
    }
    if (!regex.test(raw)) problems.push(`"${raw}" does not match pattern ${c.pattern}`);
  }
  const length = [...raw].length;
  if (c.minLength !== undefined && length < c.minLength) problems.push(`Shorter than ${c.minLength} characters`);
  if (c.maxLength !== undefined && length > c.maxLength) problems.push(`Longer than ${c.maxLength} characters`);
  for (const [key, sign] of [
    ["minimum", -1],
    ["maximum", 1],
  ] as const) {
    const boundRaw = c[key];
    if (boundRaw === undefined) continue;
    const bound = castValue(field.type, String(boundRaw));
    if (bound !== null && compareValues(value, bound) === sign) {
      problems.push(`${raw} is ${sign < 0 ? "below the minimum" : "above the maximum"} ${String(boundRaw)}`);
    }
  }
  return problems;
}
