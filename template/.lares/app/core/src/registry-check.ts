/** Which registry rows are data: the one rule views and the agenda share, matching what doctor reports. */
import type { SchemaSet } from "./schemas.ts";
import type { RegistryRecord } from "./snapshot.ts";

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
export function checkRegistries(sources: {
  readonly registries: readonly RegistryRecord[];
  readonly schemas?: Pick<SchemaSet, "registries"> | undefined;
}): ReadonlyMap<RegistryRecord, RegistryCheck> {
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
