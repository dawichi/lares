/**
 * The `lares:agenda` schema annotation (Q-018, spec/contract.md "Agenda annotation"). It marks a date field as
 * an agenda source, on a dataset field or a JSON Schema property of a typed note or registry. Validated here;
 * problems are reported by the caller as `schema.invalid` on the schema file.
 */

export const AGENDA_KEY = "lares:agenda";
export const RECURRENCES = ["yearly", "monthly", "weekly"] as const;
export type Recurrence = (typeof RECURRENCES)[number];

/** One annotated date field of one schema. */
export interface AgendaSource {
  /** The annotated date field. */
  readonly field: string;
  readonly label: string;
  readonly status?: string;
  /** Status values that still need attention; every other value is done. */
  readonly open?: readonly string[];
  /** The status enum, in schema order (the kanban columns). */
  readonly statuses?: readonly string[];
  readonly recurrence?: string;
  readonly time?: string;
}

const KEYS = new Set(["label", "status", "open", "recurrence", "time"]);

/** What a referenced field looks like, independent of the schema language. */
export interface FieldShape {
  readonly kind: "date" | "datetime" | "string" | "other";
  readonly enum?: readonly string[];
  /** The field's pattern, as written in the schema. */
  readonly pattern?: string;
}

/** The time pattern a `time` field must declare (local 24-hour `HH:MM`). Anchors `^…$` are optional. */
export const TIME_PATTERN = "([01][0-9]|2[0-3]):[0-5][0-9]";

function isTimePattern(pattern: string | undefined): boolean {
  if (pattern === undefined) return false;
  const bare = pattern.replace(/^\^/, "").replace(/\$$/, "");
  return bare === TIME_PATTERN || bare === "(?:" + TIME_PATTERN + ")";
}

/** Validates one annotation against the fields of its schema. */
export function readAnnotation(
  field: string,
  value: unknown,
  shapeOf: (name: string) => FieldShape | undefined,
): { source: AgendaSource | null; problems: string[] } {
  const problems: string[] = [];
  const where = `Field "${field}": ${AGENDA_KEY}`;
  const own = shapeOf(field);
  if (own === undefined || (own.kind !== "date" && own.kind !== "datetime")) {
    problems.push(`${where} is only allowed on a date or datetime field`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { source: null, problems: [...problems, `${where} must be an object`] };
  }
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (!KEYS.has(key)) problems.push(`${where} has an unknown key "${key}"`);
  const ref = (key: string, required: boolean): string | undefined => {
    const v = raw[key];
    if (v === undefined) {
      if (required) problems.push(`${where} needs "${key}"`);
      return undefined;
    }
    if (typeof v !== "string" || v === "") {
      problems.push(`${where}.${key} must name a field`);
      return undefined;
    }
    const shape = shapeOf(v);
    if (shape === undefined) problems.push(`${where}.${key} names an unknown field "${v}"`);
    else if (shape.kind !== "string") problems.push(`${where}.${key}: "${v}" must be a string field`);
    else if (key === "status" && (shape.enum === undefined || shape.enum.length === 0)) {
      problems.push(`${where}.status: "${v}" must have an enum`);
    } else if (
      key === "recurrence" &&
      (shape.enum === undefined ||
        shape.enum.length === 0 ||
        !shape.enum.every((r) => (RECURRENCES as readonly string[]).includes(r)))
    ) {
      // Mandatory, so that doctor reports every bad value instead of the agenda silently skipping it.
      problems.push(`${where}.recurrence: "${v}" must have an enum of ${RECURRENCES.join(", ")} (or a subset)`);
    } else if (key === "time" && !isTimePattern(shape.pattern)) {
      problems.push(`${where}.time: "${v}" must have the pattern ${TIME_PATTERN} (HH:MM)`);
    }
    return v;
  };
  const label = ref("label", true);
  const status = ref("status", false);
  const recurrence = ref("recurrence", false);
  const time = ref("time", false);
  const statuses = status === undefined ? undefined : shapeOf(status)?.enum;
  let open: readonly string[] | undefined;
  if (raw["open"] !== undefined) {
    const list = raw["open"];
    if (status === undefined) problems.push(`${where}.open needs "status"`);
    if (!Array.isArray(list) || list.length === 0 || !list.every((v) => typeof v === "string")) {
      problems.push(`${where}.open must be a non-empty list of status values`);
    } else {
      open = list as string[];
      for (const v of open) {
        if (statuses !== undefined && !statuses.includes(v))
          problems.push(`${where}.open: "${v}" is not a status value`);
      }
    }
  } else if (status !== undefined) {
    problems.push(`${where} needs "open" (the status values that still need attention)`);
  }
  if (problems.length > 0 || label === undefined) return { source: null, problems };
  return {
    source: {
      field,
      label,
      ...(status !== undefined ? { status } : {}),
      ...(open !== undefined ? { open } : {}),
      ...(statuses !== undefined ? { statuses } : {}),
      ...(recurrence !== undefined ? { recurrence } : {}),
      ...(time !== undefined ? { time } : {}),
    },
    problems: [],
  };
}

/** Every `lares:*` key anywhere in a JSON value, with its JSON pointer. */
function laresKeys(value: unknown, pointer = ""): { key: string; pointer: string }[] {
  if (value === null || typeof value !== "object") return [];
  const found: { key: string; pointer: string }[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const at = `${pointer}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`;
    if (key.startsWith("lares:")) found.push({ key, pointer: at });
    found.push(...laresKeys(child, at));
  }
  return found;
}

function jsonShape(property: unknown): FieldShape {
  const p = (property ?? {}) as Record<string, unknown>;
  const types = Array.isArray(p["type"]) ? p["type"] : [p["type"]];
  const enumValues = Array.isArray(p["enum"])
    ? (p["enum"] as unknown[]).filter((v) => typeof v === "string")
    : undefined;
  const isString = types.includes("string") || (p["type"] === undefined && enumValues !== undefined);
  if (isString && p["format"] === "date") return { kind: "date" };
  if (isString && p["format"] === "date-time") return { kind: "datetime" };
  if (isString) {
    return {
      kind: "string",
      ...(enumValues !== undefined ? { enum: enumValues as string[] } : {}),
      ...(typeof p["pattern"] === "string" ? { pattern: p["pattern"] } : {}),
    };
  }
  return { kind: "other" };
}

/**
 * Agenda sources of a JSON Schema (typed note or registry): `lares:agenda` on top-level properties only.
 * Any other `lares:*` keyword, or one in another place, is a problem.
 */
export function jsonSchemaAgenda(schema: unknown): { sources: AgendaSource[]; problems: string[] } {
  const properties = ((schema ?? {}) as Record<string, unknown>)["properties"];
  const props = properties !== null && typeof properties === "object" ? (properties as Record<string, unknown>) : {};
  const problems: string[] = [];
  const sources: AgendaSource[] = [];
  for (const { key, pointer } of laresKeys(schema)) {
    const top = /^\/properties\/([^/]+)\/lares:agenda$/.exec(pointer);
    if (key !== AGENDA_KEY) problems.push(`${pointer}: unknown keyword "${key}"`);
    else if (top === null) problems.push(`${pointer}: ${AGENDA_KEY} is only allowed on a top-level property`);
  }
  for (const [name, property] of Object.entries(props)) {
    const annotation = (property as Record<string, unknown> | null)?.[AGENDA_KEY];
    if (annotation === undefined) continue;
    const shapeOf = (field: string) => (field in props ? jsonShape(props[field]) : undefined);
    const { source, problems: found } = readAnnotation(name, annotation, shapeOf);
    problems.push(...found);
    if (source !== null) sources.push(source);
  }
  return { sources, problems };
}

/** Core's un-prefixed schema names (spec/contract.md "Names and ownership"). Adding one is a breaking change. */
export const RESERVED_SCHEMA_NAMES = {
  datasets: ["events"],
  registries: ["loops", "reminders", "decisions"],
  types: ["status"],
} as const;

/** Schema files that use a reserved name but are not core's (absent from upstream.lock). */
export function reservedNameCollisions(schemaPaths: Iterable<string>, lockedPaths: ReadonlySet<string>): string[] {
  const reserved = new Set<string>([
    ...RESERVED_SCHEMA_NAMES.datasets.map((n) => `.lares/schemas/datasets/${n}.resource.json`),
    ...RESERVED_SCHEMA_NAMES.registries.map((n) => `.lares/schemas/registries/${n}.schema.json`),
    ...RESERVED_SCHEMA_NAMES.types.map((n) => `.lares/schemas/types/${n}.schema.json`),
  ]);
  return [...schemaPaths].filter((p) => reserved.has(p) && !lockedPaths.has(p)).sort();
}
