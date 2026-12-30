/**
 * Builds the immutable VaultSnapshot (pure). CLI commands, hooks and the dashboard all read the
 * same snapshot, so a file that is valid for one is valid for all (ADR 0008).
 * Validation never drops data: invalid rows are kept as raw values next to the issues.
 */

import { RESERVED_SCHEMA_NAMES } from "./agenda-annotation.ts";
import { stockAreaEnum } from "./area-identity.ts";
import { areaOrderIssues } from "./area-order.ts";
import { pageIssues } from "./area-pages.ts";
import { viewOrderIssues } from "./area-tabs.ts";
import { readCsvTable } from "./csv.ts";
import { LEDGER_OPTIONAL_DATASETS, ledgerIssues } from "./finance-ledger.ts";
import { parseMarkdown } from "./frontmatter.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { CompiledSchema, SchemaViolation } from "./json-schema.ts";
import { checkInstalledModules, loadModules, type ModuleManifest, moduleManifestPath, moduleOf } from "./modules.ts";
import { parseFirstTable, type TableRow } from "./registry-table.ts";
import { type DatasetDeclaration, loadSchemas, type SchemaSet } from "./schemas.ts";
import { sidebarIssues } from "./sidebar.ts";
import { statusHistoryIssues } from "./status-history.ts";
import { type CellValue, castValue, checkConstraints, type DatasetResource } from "./table-schema.ts";
import type { VaultPath } from "./vault-path.ts";
import { unreadableFiles } from "./vault-reader.ts";
import { readViews, type ViewRecord } from "./views.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const MANIFEST_PATH = ".lares/manifest.yaml" as VaultPath;
const MANIFEST_SCHEMA = "manifest";

/** Directories never validated as vault content. */
const SKIPPED_PREFIXES = [".git/", ".lares/", "node_modules/", "derived/", "sources/"];

export function isContentFile(path: VaultPath): boolean {
  return (
    !/^(workspaces|mirrors|private)\//i.test(path) &&
    !SKIPPED_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
    !path.includes("/node_modules/")
  );
}

export interface NoteRecord {
  readonly path: VaultPath;
  readonly type: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly bodyStartLine: number;
}

export interface RegistryRecord {
  readonly path: VaultPath;
  readonly schema: string;
  readonly headers: readonly string[];
  /** All rows, valid or not. */
  readonly rows: readonly TableRow[];
}

export interface DatasetRow {
  readonly line: number;
  readonly values: ReadonlyMap<string, CellValue>;
}

export interface DatasetRecord {
  readonly name: string;
  readonly path: VaultPath;
  readonly resource: DatasetResource;
  /** Rows that passed every check, typed. `null` when the dataset could not be read at all. */
  readonly rows: readonly DatasetRow[] | null;
  /** Rows with at least one error, as raw strings, so nothing is silently dropped. */
  readonly invalidRows: readonly { readonly line: number; readonly values: Readonly<Record<string, string>> }[];
}

export interface VaultSnapshot {
  readonly files: readonly VaultPath[];
  readonly manifest: Readonly<Record<string, unknown>> | null;
  /**
   * `vault.timezone` as written, also from a manifest the schema rejects (`manifest` is then null): the only value
   * read from an invalid manifest, so the date doesn't move because of an unrelated mistake. Not checked as a zone.
   */
  readonly timezone: string | null;
  readonly schemas: SchemaSet;
  /** Installed module manifests by name. */
  readonly modules: ReadonlyMap<string, ModuleManifest>;
  readonly notes: readonly NoteRecord[];
  readonly registries: readonly RegistryRecord[];
  readonly datasets: ReadonlyMap<string, DatasetRecord>;
  /** Valid dashboard views (`.lares/views/`, LARES-042). */
  readonly views: readonly ViewRecord[];
  readonly issues: readonly DataIssue[];
}

function sortedPaths(files: ReadonlyMap<VaultPath, string>): VaultPath[] {
  return [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function manifestTimezone(text: string | undefined): string | null {
  const parsed = text === undefined ? undefined : parseYamlMapping(text);
  const vault = parsed?.ok ? parsed.value["vault"] : undefined;
  const zone = typeof vault === "object" && vault !== null ? (vault as Record<string, unknown>)["timezone"] : undefined;
  return typeof zone === "string" ? zone : null;
}

function readManifest(
  files: ReadonlyMap<VaultPath, string>,
  schemas: SchemaSet,
  issues: DataIssue[],
): Record<string, unknown> | null {
  const text = files.get(MANIFEST_PATH);
  // Present but unreadable: `file.unreadable` already names it.
  if (text === undefined && unreadableFiles(files).some((file) => file.path === MANIFEST_PATH)) return null;
  if (text === undefined) {
    issues.push(
      issue(
        "framework.manifest-missing",
        MANIFEST_PATH,
        "No .lares/manifest.yaml: this vault was not installed by /setup",
        {},
        "warning",
      ),
    );
    return null;
  }
  const parsed = parseYamlMapping(text);
  if (!parsed.ok) {
    issues.push(issue("framework.manifest-invalid", MANIFEST_PATH, parsed.message, { line: parsed.line }));
    return null;
  }
  const manifest = parsed.value;
  const schema = schemas.framework.get(MANIFEST_SCHEMA);
  if (schema === undefined) {
    issues.push(
      issue(
        "framework.manifest-invalid",
        MANIFEST_PATH,
        "Framework schema .lares/schemas/framework/manifest.schema.json is missing",
      ),
    );
    return null;
  }
  const violations = schema.validate(manifest);
  for (const v of violations) {
    issues.push(
      issue("framework.manifest-invalid", MANIFEST_PATH, `${v.pointer || "/"}: ${v.message}`, { field: v.field }),
    );
  }
  return violations.length === 0 ? manifest : null;
}

function requiredColumns(schema: CompiledSchema): string[] {
  const required = schema.source["required"];
  return Array.isArray(required) ? required.filter((c): c is string => typeof c === "string") : [];
}

interface MarkdownResult {
  note?: NoteRecord;
  registry?: RegistryRecord;
  issues: DataIssue[];
}

const AREA_STATUS_PATH = /^areas\/[^/]+\/status\.md$/;

/**
 * An unknown `icon` or `color` on an area's status note is cosmetic: the dashboard falls back to
 * its default, so the violation is a warning. Any other violation, and any other note, stays an error.
 */
function isAreaIdentityMiss(
  path: VaultPath,
  type: string,
  frontmatter: Readonly<Record<string, unknown>>,
  violation: SchemaViolation,
  schema: CompiledSchema,
): boolean {
  const { field } = violation;
  return (
    type === "status" &&
    AREA_STATUS_PATH.test(path) &&
    violation.keyword === "enum" &&
    field !== undefined &&
    stockAreaEnum(schema.source, field) &&
    violation.pointer === `/${field}` &&
    typeof frontmatter[field] === "string"
  );
}

/** An area's status note without a type is still an area, but nothing of its status can be read: say so. */
function untypedStatus(path: VaultPath, hasFrontmatter: boolean): DataIssue[] {
  if (!AREA_STATUS_PATH.test(path)) return [];
  return [
    issue(
      "status.untyped",
      path,
      hasFrontmatter
        ? "No type: in the frontmatter. Add type: status so the dashboard can read this area's status."
        : "No frontmatter. Start the file with ---, type: status and --- so the dashboard can read this area's status.",
      { line: 1 },
      "warning",
    ),
  ];
}

function readMarkdown(path: VaultPath, text: string, schemas: SchemaSet): MarkdownResult {
  const parsed = parseMarkdown(path, text);
  if (parsed.issues.length > 0) return { issues: [...parsed.issues] };
  if (parsed.frontmatter === null) return { issues: untypedStatus(path, false) };
  const type = parsed.frontmatter["type"];
  if (type === undefined) return { issues: untypedStatus(path, true) };

  if (type === "registry") {
    const schemaName = parsed.frontmatter["schema"];
    const schema = typeof schemaName === "string" ? schemas.registries.get(schemaName) : undefined;
    if (schema === undefined) {
      return {
        issues: [
          issue("registry.unknown-schema", path, `No registry schema named "${String(schemaName)}"`, { line: 3 }),
        ],
      };
    }
    const { table, issues } = parseFirstTable(path, parsed.body, parsed.bodyStartLine);
    if (table === null) return { issues };
    const registry: RegistryRecord = { path, schema: String(schemaName), headers: table.headers, rows: table.rows };
    const missing = requiredColumns(schema).filter((column) => !table.headers.includes(column));
    if (missing.length > 0) {
      for (const column of missing) {
        issues.push(
          issue("registry.missing-column", path, `Required column "${column}" is missing`, {
            line: table.headerLine,
            field: column,
          }),
        );
      }
      return { registry, issues };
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
    return { registry, issues };
  }

  if (typeof type !== "string" || !schemas.types.has(type)) {
    return { issues: [issue("note.unknown-type", path, `No schema for note type "${String(type)}"`, { line: 2 })] };
  }
  const schema = schemas.types.get(type) as CompiledSchema;
  const { frontmatter } = parsed;
  const issues = schema.validate(frontmatter).map((v) => {
    const cosmetic = isAreaIdentityMiss(path, type, frontmatter, v, schema);
    const message = cosmetic
      ? v.field === "icon"
        ? "Unknown area icon. The dashboard shows the title without an icon."
        : "Unknown area color. The dashboard uses the default text color."
      : v.message;
    return issue(
      "note.schema-violation",
      path,
      v.field !== undefined ? `${v.field}: ${message}` : message,
      { field: v.field },
      cosmetic ? "warning" : "error",
    );
  });
  return { note: { path, type, frontmatter, bodyStartLine: parsed.bodyStartLine }, issues };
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

function readDataset(
  declaration: DatasetDeclaration,
  text: string | undefined,
  issues: DataIssue[],
  unreadable: ReadonlySet<VaultPath>,
): DatasetRecord {
  const { resource, csvPath, declaredIn } = declaration;
  const empty: DatasetRecord = { name: resource.name, path: csvPath, resource, rows: null, invalidRows: [] };
  // The file exists but could not be read: `file.unreadable` names it. The dataset is unreadable, not missing.
  if (text === undefined && unreadable.has(csvPath)) return empty;
  if (text === undefined) {
    // A core dataset (events), the ledger's budgets and one marked `lares:optional` are optional data: no file means no rows. Any other
    // must exist, so a file deleted by accident is reported.
    if (
      resource.optional ||
      LEDGER_OPTIONAL_DATASETS.has(resource.name) ||
      (RESERVED_SCHEMA_NAMES.datasets as readonly string[]).includes(resource.name)
    ) {
      return { ...empty, rows: [] };
    }
    issues.push(
      issue("dataset.missing-file", declaredIn, `Dataset "${resource.name}" declares ${csvPath}, which does not exist`),
    );
    return empty;
  }
  const { table, issues: csvIssues } = readCsvTable(csvPath, text);
  issues.push(...csvIssues);
  if (table === null) return empty;

  const fields = resource.schema.fields;
  const declared = fields.map((f) => f.name);
  const primaryKey = new Set(resource.schema.primaryKey);
  const required = new Set(
    fields.filter((f) => f.constraints?.required === true || primaryKey.has(f.name)).map((f) => f.name),
  );
  const absent = declared.filter((name) => !table.header.includes(name));
  const missing = absent.filter((name) => required.has(name));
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
    return empty;
  }
  // An optional field may come without its column, so a release can add one without breaking existing files. It
  // is still reported: a column lost by accident must not go unnoticed. A misspelled one is undeclared, above.
  if (absent.length > 0) {
    issues.push(
      issue(
        "dataset.missing-column",
        csvPath,
        `Optional ${absent.length === 1 ? "column" : "columns"} missing from the header, read as empty: ${absent.join(", ")}`,
        { line: 1 },
        "warning",
      ),
    );
  }

  const missingValues = new Set(resource.schema.missingValues);
  const rows: DatasetRow[] = [];
  const invalidRows: { line: number; values: Readonly<Record<string, string>> }[] = [];
  const seenUnique = new Map<string, Set<string>>();
  const seenKeys = new Set<string>();

  for (const row of table.rows) {
    const values = new Map<string, CellValue>();
    let rowValid = true;
    const fail = (code: "dataset.constraint-violation" | "dataset.type-mismatch", field: string, message: string) => {
      issues.push(issue(code, csvPath, `${field}: ${message}`, { line: row.line, field }));
      rowValid = false;
    };
    for (const field of fields) {
      const raw = row.values[field.name];
      if (raw === undefined || missingValues.has(raw)) {
        if (required.has(field.name)) fail("dataset.constraint-violation", field.name, "a value is required");
        continue;
      }
      const value = castValue(field.type, raw);
      if (value === null) {
        fail("dataset.type-mismatch", field.name, `"${raw}" is not a valid ${field.type}`);
        continue;
      }
      for (const problem of checkConstraints(field, raw, value))
        fail("dataset.constraint-violation", field.name, problem);
      if (field.constraints?.unique === true) {
        const seen = seenUnique.get(field.name) ?? new Set<string>();
        if (seen.has(value.key)) fail("dataset.constraint-violation", field.name, `"${raw}" must be unique`);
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
              { line: row.line },
            ),
          );
          rowValid = false;
        }
        seenKeys.add(key);
      }
    }
    if (rowValid) rows.push({ line: row.line, values });
    else invalidRows.push({ line: row.line, values: row.values });
  }
  return { name: resource.name, path: csvPath, resource, rows, invalidRows };
}

/**
 * A foreign key into another module's dataset is allowed only when the referencing module declares
 * that module in its `module.yaml` `depends` list (Q-004). The rows are still checked either way.
 */
function checkModuleDependencies(
  schemas: SchemaSet,
  modules: ReadonlyMap<string, ModuleManifest>,
  issues: DataIssue[],
): void {
  for (const declaration of schemas.datasets.values()) {
    const owner = moduleOf(declaration.resource.name);
    for (const fk of declaration.resource.schema.foreignKeys) {
      if (fk.reference.resource === "") continue;
      // Vault-owned datasets (no prefix) belong to no module: no dependency to declare, either way.
      if (!declaration.resource.name.includes(".") || !fk.reference.resource.includes(".")) continue;
      const target = moduleOf(fk.reference.resource);
      if (target === owner || modules.get(owner)?.depends.has(target) === true) continue;
      issues.push(
        issue(
          "schema.undeclared-dependency",
          declaration.declaredIn,
          `foreignKey to "${fk.reference.resource}" needs module "${target}" in the "depends" list of ${moduleManifestPath(owner)}`,
          { field: fk.fields[0] },
        ),
      );
    }
  }
}

function checkForeignKeys(datasets: ReadonlyMap<string, DatasetRecord>, issues: DataIssue[]): void {
  const keyCache = new Map<string, Set<string>>();
  for (const dataset of datasets.values()) {
    if (dataset.rows === null) continue;
    for (const fk of dataset.resource.schema.foreignKeys) {
      const targetName = fk.reference.resource === "" ? dataset.name : fk.reference.resource;
      const target = datasets.get(targetName);
      if (target?.rows == null) continue; // unreadable target: reported elsewhere, FK check skipped
      const cacheKey = `${targetName}|${fk.reference.fields.join(",")}`;
      let targetKeys = keyCache.get(cacheKey);
      if (targetKeys === undefined) {
        targetKeys = new Set(
          target.rows.map((r) => keyOf(r.values, fk.reference.fields)).filter((k): k is string => k !== null),
        );
        keyCache.set(cacheKey, targetKeys);
      }
      for (const row of dataset.rows) {
        const key = keyOf(row.values, fk.fields);
        if (key !== null && !targetKeys.has(key)) {
          const shown = fk.fields.map((f) => row.values.get(f)?.key ?? "").join(", ");
          issues.push(
            issue(
              "dataset.foreign-key-violation",
              dataset.path,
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

const LINK = /^([a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)?):(.+)$/;

/**
 * `lares:links` fields (spec/contract.md): each space-separated `<dataset>:<key>` must name an existing row of a
 * dataset with a single-field primary key. One direction only: the linked dataset knows nothing of the link.
 */
function checkLinks(datasets: ReadonlyMap<string, DatasetRecord>, issues: DataIssue[]): void {
  const keys = new Map<string, Set<string> | null>();
  const keysOf = (name: string): Set<string> | null | undefined => {
    if (keys.has(name)) return keys.get(name);
    const target = datasets.get(name);
    if (target === undefined) return undefined;
    const pk = target.resource.schema.primaryKey;
    const field = pk.length === 1 ? pk[0] : undefined;
    const set =
      field === undefined || target.rows === null
        ? null
        : new Set(target.rows.map((r) => r.values.get(field)?.key).filter((k): k is string => k !== undefined));
    keys.set(name, set);
    return set;
  };
  for (const dataset of datasets.values()) {
    if (dataset.rows === null || dataset.resource.links.length === 0) continue;
    for (const row of dataset.rows) {
      for (const field of dataset.resource.links) {
        const value = row.values.get(field);
        if (value?.type !== "string") continue;
        for (const ref of value.value.split(/\s+/).filter((r) => r !== "")) {
          const at = { line: row.line, field };
          const match = LINK.exec(ref);
          if (match === null) {
            issues.push(issue("link.invalid", dataset.path, `"${ref}" is not <dataset>:<key>`, at));
            continue;
          }
          const [, name = "", key = ""] = match;
          const set = keysOf(name);
          if (set === undefined) {
            issues.push(issue("link.unknown-dataset", dataset.path, `"${ref}": no dataset named ${name}`, at));
          } else if (set === null) {
            const unreadable = datasets.get(name)?.rows === null;
            if (!unreadable) {
              issues.push(issue("link.invalid", dataset.path, `"${ref}": ${name} has no single-field primary key`, at));
            }
          } else if (!set.has(key)) {
            issues.push(issue("link.unknown-row", dataset.path, `"${ref}": ${name} has no row ${key}`, at));
          }
        }
      }
    }
  }
}

/**
 * Builds the snapshot from vault files (vault-relative path → text): Markdown, CSV,
 * `.lares/schemas/**.json` and `.lares/manifest.yaml`. Never throws. Files that `readVaultFiles` could not read are
 * `file.unreadable` errors; everything else is built as usual.
 */
export function buildSnapshot(files: ReadonlyMap<VaultPath, string>): VaultSnapshot {
  const schemas = loadSchemas(files);
  const unreadable = unreadableFiles(files);
  const issues: DataIssue[] = [
    ...schemas.issues,
    ...unreadable.map((file) =>
      issue("file.unreadable", file.path, `Lares can't read this file (${file.reason}). Only this file is skipped.`),
    ),
  ];
  const unreadablePaths = new Set(unreadable.map((file) => file.path));
  const manifest = readManifest(files, schemas, issues);
  const modules = loadModules(files, schemas, issues);
  checkInstalledModules(manifest, MANIFEST_PATH, modules, schemas, issues);
  checkModuleDependencies(schemas, modules, issues);
  issues.push(...areaOrderIssues(manifest, files.keys()));
  const notes: NoteRecord[] = [];
  const registries: RegistryRecord[] = [];
  const paths = sortedPaths(files);

  for (const path of paths) {
    if (!path.endsWith(".md") || !isContentFile(path)) continue;
    const result = readMarkdown(path, files.get(path) ?? "", schemas);
    if (result.note !== undefined) notes.push(result.note);
    if (result.registry !== undefined) registries.push(result.registry);
    issues.push(...result.issues);
  }

  for (const name of RESERVED_SCHEMA_NAMES.registries) {
    const path = `${name}.md` as VaultPath;
    if (
      schemas.registries.has(name) &&
      !issues.some((i) => i.path === path && i.severity === "error") &&
      !registries.some((r) => r.path === path && r.schema === name)
    ) {
      issues.push(
        issue("registry.missing-core", path, `Restore ${path} with type: registry, schema: ${name} and its table.`),
      );
    }
  }
  const ids = new Map<string, string>();
  for (const registry of registries) {
    for (const row of registry.rows) {
      const id = row.cells["id"];
      if (!id) continue;
      const key = JSON.stringify([registry.schema, id]);
      const first = ids.get(key);
      if (first)
        issues.push(
          issue("registry.duplicate-id", registry.path, `ID already used at ${first}. Assign a unique ID.`, {
            line: row.line,
            field: "id",
          }),
        );
      else ids.set(key, `${registry.path}:${row.line}`);
    }
  }

  const datasets = new Map<string, DatasetRecord>();
  for (const declaration of [...schemas.datasets.values()].sort((a, b) =>
    a.resource.name < b.resource.name ? -1 : 1,
  )) {
    datasets.set(
      declaration.resource.name,
      readDataset(declaration, files.get(declaration.csvPath), issues, unreadablePaths),
    );
  }
  checkForeignKeys(datasets, issues);
  checkLinks(datasets, issues);
  issues.push(...ledgerIssues(datasets));

  issues.sort((a, b) => (a.path === b.path ? (a.line ?? 0) - (b.line ?? 0) : a.path < b.path ? -1 : 1));
  const views = readViews(files, schemas, { datasets, registries, notes }, issues);
  const snapshot: VaultSnapshot = {
    files: paths,
    manifest,
    timezone: manifestTimezone(files.get(MANIFEST_PATH)),
    schemas,
    modules,
    notes,
    registries,
    datasets,
    views,
    issues,
  };
  // The views are read now: `view_order` can be checked against them (it shares the issues array).
  issues.push(...viewOrderIssues(snapshot));
  issues.push(...sidebarIssues(snapshot));
  // Approved area pages (`pages:` in a status note) are checked against the views and the page files.
  issues.push(...pageIssues(snapshot, files));
  // A status note that reads like a log is only a hint (v0.5.3); nothing is moved for the owner.
  issues.push(...statusHistoryIssues(files));
  return snapshot;
}
