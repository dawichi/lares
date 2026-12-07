/**
 * Loads the vault's schemas from `.lares/schemas/` (ADR 0008):
 *   types/<name>.schema.json            typed notes
 *   registries/<name>.schema.json       registry rows
 *   framework/<name>.schema.json        Lares' own files (manifest)
 *   datasets/<name>.resource.json       Tabular Data Resources (Lares subset)
 */
import { type AgendaSource, jsonSchemaAgenda } from "./agenda-annotation.ts";
import { type DataIssue, issue } from "./issues.ts";
import { type CompiledSchema, compileJsonSchema } from "./json-schema.ts";
import { type DatasetResource, parseResourceDescriptor } from "./table-schema.ts";
import { toVaultPath, type VaultPath } from "./vault-path.ts";

export const SCHEMA_ROOT = ".lares/schemas/";

export interface DatasetDeclaration {
  readonly resource: DatasetResource;
  /** Normalized CSV path. */
  readonly csvPath: VaultPath;
  /** The descriptor file that declared it. */
  readonly declaredIn: VaultPath;
}

export interface SchemaSet {
  readonly types: ReadonlyMap<string, CompiledSchema>;
  readonly registries: ReadonlyMap<string, CompiledSchema>;
  readonly framework: ReadonlyMap<string, CompiledSchema>;
  readonly datasets: ReadonlyMap<string, DatasetDeclaration>;
  /** Agenda sources of typed notes and registries, by schema name (datasets carry theirs in the resource). */
  readonly agenda: {
    readonly types: ReadonlyMap<string, readonly AgendaSource[]>;
    readonly registries: ReadonlyMap<string, readonly AgendaSource[]>;
  };
  readonly issues: readonly DataIssue[];
}

const LAYOUT =
  /^\.lares\/schemas\/(types|registries|framework)\/([a-z0-9][a-z0-9.-]*)\.schema\.json$|^\.lares\/schemas\/datasets\/([a-z0-9][a-z0-9.-]*)\.resource\.json$/;

function parseJson(path: VaultPath, text: string, issues: DataIssue[]): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    issues.push(
      issue("schema.invalid", path, `Not valid JSON: ${error instanceof Error ? error.message : "parse error"}`),
    );
    return undefined;
  }
}

/** Builds the schema set from all vault files (non-schema files are ignored). Never throws. */
export function loadSchemas(files: ReadonlyMap<VaultPath, string>): SchemaSet {
  const types = new Map<string, CompiledSchema>();
  const registries = new Map<string, CompiledSchema>();
  const framework = new Map<string, CompiledSchema>();
  const datasets = new Map<string, DatasetDeclaration>();
  const agendaTypes = new Map<string, readonly AgendaSource[]>();
  const agendaRegistries = new Map<string, readonly AgendaSource[]>();
  const issues: DataIssue[] = [];

  for (const [path, text] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!path.startsWith(SCHEMA_ROOT)) continue;
    const match = LAYOUT.exec(path);
    if (match === null) continue;
    const [, kind, schemaName, datasetName] = match;
    const json = parseJson(path, text, issues);
    if (json === undefined) continue;

    if (datasetName !== undefined) {
      const { resource, problems } = parseResourceDescriptor(json);
      if (resource === null) {
        for (const problem of problems) issues.push(issue("schema.invalid", path, problem));
        continue;
      }
      if (resource.name !== datasetName) {
        issues.push(
          issue("schema.invalid", path, `Resource name "${resource.name}" must match the file name "${datasetName}"`),
        );
        continue;
      }
      const csvPath = toVaultPath(resource.path);
      if (!csvPath.ok || !csvPath.path.endsWith(".csv")) {
        issues.push(
          issue("schema.invalid", path, `Resource path "${resource.path}" must be a vault-relative .csv path`),
        );
        continue;
      }
      datasets.set(resource.name, { resource, csvPath: csvPath.path, declaredIn: path });
      continue;
    }

    const compiled = compileJsonSchema(json);
    if (!compiled.ok) {
      issues.push(issue("schema.invalid", path, compiled.message));
      continue;
    }
    // JSON Schema ignores unknown keywords, so Lares checks its own (`lares:*`) here.
    const agenda = jsonSchemaAgenda(json);
    for (const problem of agenda.problems) issues.push(issue("schema.invalid", path, problem));
    if (kind === "types" && agenda.sources.length > 0) agendaTypes.set(schemaName ?? "", agenda.sources);
    if (kind === "registries" && agenda.sources.length > 0) agendaRegistries.set(schemaName ?? "", agenda.sources);
    (kind === "types" ? types : kind === "framework" ? framework : registries).set(schemaName ?? "", compiled.schema);
  }

  // Foreign keys must reference declared datasets and fields.
  for (const declaration of datasets.values()) {
    for (const fk of declaration.resource.schema.foreignKeys) {
      const targetName = fk.reference.resource === "" ? declaration.resource.name : fk.reference.resource;
      const target = datasets.get(targetName);
      if (target === undefined) {
        issues.push(
          issue("schema.invalid", declaration.declaredIn, `foreignKey references unknown dataset "${targetName}"`),
        );
        continue;
      }
      const targetFields = new Set(target.resource.schema.fields.map((f) => f.name));
      for (const field of fk.reference.fields) {
        if (!targetFields.has(field)) {
          issues.push(
            issue(
              "schema.invalid",
              declaration.declaredIn,
              `foreignKey references unknown field "${targetName}.${field}"`,
            ),
          );
        }
      }
    }
  }

  return {
    types,
    registries,
    framework,
    datasets,
    agenda: { types: agendaTypes, registries: agendaRegistries },
    issues,
  };
}
