/**
 * Contract validation of a whole vault (pure). Input: every relevant vault file as text.
 * Output: data issues. Validation never drops data; it only reports.
 */
import { readCsvTable } from "./csv.ts";
import { parseMarkdown } from "./frontmatter.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { CompiledSchema } from "./json-schema.ts";
import { parseFirstTable } from "./registry-table.ts";
import { type DatasetDeclaration, loadSchemas, type SchemaSet } from "./schemas.ts";
import { type CellValue, castValue, checkConstraints } from "./table-schema.ts";
import type { VaultPath } from "./vault-path.ts";

/** Directories never validated as vault content. */
const SKIPPED_PREFIXES = [".git/", ".lares/", "node_modules/", "derived/", "sources/"];

export function isContentFile(path: VaultPath): boolean {
  return !SKIPPED_PREFIXES.some((prefix) => path.startsWith(prefix)) && !path.includes("/node_modules/");
}

/** Validates one Markdown file: prose, typed note or registry. */
export function validateMarkdown(path: VaultPath, text: string, schemas: SchemaSet): DataIssue[] {
  const parsed = parseMarkdown(path, text);
  if (parsed.issues.length > 0 || parsed.frontmatter === null) return [...parsed.issues];
  const type = parsed.frontmatter["type"];
  if (type === undefined) return [];
  if (type === "registry")
    return validateRegistry(path, parsed.frontmatter, parsed.body, parsed.bodyStartLine, schemas);
  if (typeof type !== "string" || !schemas.types.has(type)) {
    return [issue("note.unknown-type", path, `No schema for note type "${String(type)}"`, { line: 2 })];
  }
  const schema = schemas.types.get(type) as CompiledSchema;
  return schema.validate(parsed.frontmatter).map((v) =>
    issue("note.schema-violation", path, v.field !== undefined ? `${v.field}: ${v.message}` : v.message, {
      field: v.field,
    }),
  );
}

function requiredColumns(schema: CompiledSchema): string[] {
  const required = schema.source["required"];
  return Array.isArray(required) ? required.filter((c): c is string => typeof c === "string") : [];
}

function validateRegistry(
  path: VaultPath,
  frontmatter: Readonly<Record<string, unknown>>,
  body: string,
  bodyStartLine: number,
  schemas: SchemaSet,
): DataIssue[] {
  const schemaName = frontmatter["schema"];
  const schema = typeof schemaName === "string" ? schemas.registries.get(schemaName) : undefined;
  if (schema === undefined) {
    return [issue("registry.unknown-schema", path, `No registry schema named "${String(schemaName)}"`, { line: 3 })];
  }
  const { table, issues } = parseFirstTable(path, body, bodyStartLine);
  if (table === null) return issues;
  const missing = requiredColumns(schema).filter((column) => !table.headers.includes(column));
  if (missing.length > 0) {
    return [
      ...issues,
      ...missing.map((column) =>
        issue("registry.missing-column", path, `Required column "${column}" is missing`, {
          line: table.headerLine,
          field: column,
        }),
      ),
    ];
  }
  for (const row of table.rows) {
    for (const v of schema.validate(row.cells)) {
      issues.push(
        issue("registry.row-invalid", path, v.field !== undefined ? `${v.field}: ${v.message}` : v.message, {
          line: row.line,
          field: v.field,
        }),
      );
    }
  }
  return issues;
}

interface DatasetState {
  readonly declaration: DatasetDeclaration;
  /** Valid rows: cast values by field name. `null` when the dataset could not be read. */
  readonly rows: { line: number; values: Map<string, CellValue> }[] | null;
}

function keyOf(values: ReadonlyMap<string, CellValue>, fields: readonly string[]): string | null {
  const parts: string[] = [];
  for (const field of fields) {
    const value = values.get(field);
    if (value === undefined) return null;
    parts.push(value.key);
  }
  return JSON.stringify(parts);
}

function readDataset(declaration: DatasetDeclaration, text: string | undefined, issues: DataIssue[]): DatasetState {
  const { resource, csvPath, declaredIn } = declaration;
  if (text === undefined) {
    issues.push(
      issue("dataset.missing-file", declaredIn, `Dataset "${resource.name}" declares ${csvPath}, which does not exist`),
    );
    return { declaration, rows: null };
  }
  const { table, issues: csvIssues } = readCsvTable(csvPath, text);
  issues.push(...csvIssues);
  if (table === null) return { declaration, rows: null };

  const fields = resource.schema.fields;
  const declared = fields.map((f) => f.name);
  const missing = declared.filter((name) => !table.header.includes(name));
  const extra = table.header.filter((name) => !declared.includes(name));
  if (missing.length > 0 || extra.length > 0) {
    const detail = [
      missing.length > 0 ? `missing: ${missing.join(", ")}` : "",
      extra.length > 0 ? `undeclared: ${extra.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("; ");
    issues.push(
      issue("dataset.header-mismatch", csvPath, `Header does not match "${resource.name}" (${detail})`, { line: 1 }),
    );
    return { declaration, rows: null };
  }

  const missingValues = new Set(resource.schema.missingValues);
  const primaryKey = new Set(resource.schema.primaryKey);
  const rows: { line: number; values: Map<string, CellValue> }[] = [];
  const seenUnique = new Map<string, Set<string>>();
  const seenKeys = new Set<string>();

  for (const row of table.rows) {
    const values = new Map<string, CellValue>();
    let rowValid = true;
    for (const field of fields) {
      const raw = row.values[field.name];
      if (raw === undefined || missingValues.has(raw)) {
        if (field.constraints?.required === true || primaryKey.has(field.name)) {
          issues.push(
            issue("dataset.constraint-violation", csvPath, `${field.name}: a value is required`, {
              line: row.line,
              field: field.name,
            }),
          );
          rowValid = false;
        }
        continue;
      }
      const value = castValue(field.type, raw);
      if (value === null) {
        issues.push(
          issue("dataset.type-mismatch", csvPath, `${field.name}: "${raw}" is not a valid ${field.type}`, {
            line: row.line,
            field: field.name,
          }),
        );
        rowValid = false;
        continue;
      }
      for (const problem of checkConstraints(field, raw, value)) {
        issues.push(
          issue("dataset.constraint-violation", csvPath, `${field.name}: ${problem}`, {
            line: row.line,
            field: field.name,
          }),
        );
        rowValid = false;
      }
      if (field.constraints?.unique === true) {
        const seen = seenUnique.get(field.name) ?? new Set<string>();
        if (seen.has(value.key)) {
          issues.push(
            issue("dataset.constraint-violation", csvPath, `${field.name}: "${raw}" must be unique`, {
              line: row.line,
              field: field.name,
            }),
          );
          rowValid = false;
        }
        seen.add(value.key);
        seenUnique.set(field.name, seen);
      }
      values.set(field.name, value);
    }
    if (resource.schema.primaryKey.length > 0) {
      const key = keyOf(values, resource.schema.primaryKey);
      if (key !== null) {
        if (seenKeys.has(key)) {
          issues.push(
            issue(
              "dataset.duplicate-primary-key",
              csvPath,
              `Primary key (${resource.schema.primaryKey.join(", ")}) repeats an earlier row`,
              {
                line: row.line,
              },
            ),
          );
          rowValid = false;
        }
        seenKeys.add(key);
      }
    }
    if (rowValid) rows.push({ line: row.line, values });
  }
  return { declaration, rows };
}

function checkForeignKeys(states: ReadonlyMap<string, DatasetState>, issues: DataIssue[]): void {
  const keyCache = new Map<string, Set<string>>();
  for (const state of states.values()) {
    if (state.rows === null) continue;
    const { resource, csvPath } = state.declaration;
    for (const fk of resource.schema.foreignKeys) {
      const targetName = fk.reference.resource === "" ? resource.name : fk.reference.resource;
      const target = states.get(targetName);
      if (target?.rows == null) continue; // unreadable target: reported elsewhere, FK check skipped
      const cacheKey = `${targetName}|${fk.reference.fields.join(",")}`;
      let targetKeys = keyCache.get(cacheKey);
      if (targetKeys === undefined) {
        targetKeys = new Set(
          target.rows.map((r) => keyOf(r.values, fk.reference.fields)).filter((k): k is string => k !== null),
        );
        keyCache.set(cacheKey, targetKeys);
      }
      for (const row of state.rows) {
        const key = keyOf(row.values, fk.fields);
        if (key !== null && !targetKeys.has(key)) {
          const shown = fk.fields.map((f) => row.values.get(f)?.key ?? "").join(", ");
          issues.push(
            issue(
              "dataset.foreign-key-violation",
              csvPath,
              `(${fk.fields.join(", ")}) = (${shown}) has no match in ${targetName}`,
              {
                line: row.line,
                field: fk.fields[0],
              },
            ),
          );
        }
      }
    }
  }
}

export interface VaultCheck {
  readonly schemas: SchemaSet;
  readonly issues: readonly DataIssue[];
}

/**
 * Validates every content file and dataset of a vault.
 * `files` holds vault-relative paths → text for all Markdown, CSV and schema files.
 */
export function checkVault(files: ReadonlyMap<VaultPath, string>): VaultCheck {
  const schemas = loadSchemas(files);
  const issues: DataIssue[] = [...schemas.issues];
  for (const [path, text] of files) {
    if (path.endsWith(".md") && isContentFile(path)) issues.push(...validateMarkdown(path, text, schemas));
  }
  const states = new Map<string, DatasetState>();
  for (const declaration of schemas.datasets.values()) {
    states.set(declaration.resource.name, readDataset(declaration, files.get(declaration.csvPath), issues));
  }
  checkForeignKeys(states, issues);
  return { schemas, issues };
}
