/**
 * Internal JSON Schema validator interface (ADR 0016, Q-012).
 *
 * This is the ONLY module allowed to import the validator library (enforced by Biome).
 * The library must be eval-free so core runs under the dashboard's strict CSP; a permanent
 * test in test/csp.test.ts fails if an upgrade introduces runtime code generation.
 */
import { type OutputUnit, Validator } from "@cfworker/json-schema";

export interface SchemaViolation {
  /** JSON Pointer of the failing instance location, e.g. "" (root) or "/status". */
  readonly pointer: string;
  /** Top-level property the violation is about, when there is one. */
  readonly field?: string;
  readonly keyword: string;
  readonly message: string;
}

export interface CompiledSchema {
  /** The raw schema document. */
  readonly source: Readonly<Record<string, unknown>>;
  validate(value: unknown): SchemaViolation[];
}

export type CompileResult =
  | { readonly ok: true; readonly schema: CompiledSchema }
  | { readonly ok: false; readonly message: string };

/** Keywords that only summarize failures already reported by nested keywords. */
const WRAPPER_KEYWORDS = new Set([
  "properties",
  "items",
  "prefixItems",
  "$ref",
  "$dynamicRef",
  "allOf",
  "patternProperties",
  "dependentSchemas",
  "then",
  "else",
  "unevaluatedProperties",
  "unevaluatedItems",
]);

const REQUIRED_PROPERTY = /required property "([^"]+)"/;

function toViolation(unit: OutputUnit): SchemaViolation {
  const pointer = unit.instanceLocation.replace(/^#/, "");
  const first = pointer.split("/")[1];
  const required = unit.keyword === "required" ? REQUIRED_PROPERTY.exec(unit.error)?.[1] : undefined;
  const field = required ?? (first !== undefined ? first.replaceAll("~1", "/").replaceAll("~0", "~") : undefined);
  return { pointer, keyword: unit.keyword, message: unit.error, ...(field !== undefined ? { field } : {}) };
}

/** Compiles a JSON Schema (draft 2020-12). Never throws. */
export function compileJsonSchema(schema: unknown): CompileResult {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    return { ok: false, message: "A JSON Schema must be an object" };
  }
  try {
    const validator = new Validator(schema as never, "2020-12", false);
    return {
      ok: true,
      schema: {
        source: schema as Record<string, unknown>,
        validate(value: unknown): SchemaViolation[] {
          const { valid, errors } = validator.validate(value);
          if (valid) return [];
          const leaves = errors.filter((unit) => !WRAPPER_KEYWORDS.has(unit.keyword));
          return (leaves.length > 0 ? leaves : errors).map(toViolation);
        },
      },
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Schema could not be compiled" };
  }
}
