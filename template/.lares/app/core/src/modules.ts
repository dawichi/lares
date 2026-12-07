/**
 * Installed module manifests: `.lares/modules/<name>/module.yaml` (ADR 0015, proposed).
 * Core reads only what the contract needs today: the module's name and the modules it depends on.
 * The full format is defined with the first module (LARES-030); the framework schema allows other keys.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { SchemaSet } from "./schemas.ts";
import type { VaultPath } from "./vault-path.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const MODULES_ROOT = ".lares/modules/";
const MODULE_SCHEMA = "module";
const MODULE_FILE = /^\.lares\/modules\/([^/]+)\/module\.yaml$/;

export interface ModuleManifest {
  readonly name: string;
  readonly path: VaultPath;
  /** Modules this module may reference (cross-module foreign keys). */
  readonly depends: ReadonlySet<string>;
}

/** The module that owns a namespaced name (`<module>.<name>`). */
export function moduleOf(namespacedName: string): string {
  const dot = namespacedName.indexOf(".");
  return dot === -1 ? namespacedName : namespacedName.slice(0, dot);
}

export function moduleManifestPath(module: string): VaultPath {
  return `${MODULES_ROOT}${module}/module.yaml` as VaultPath;
}

/** Reads every module manifest. Invalid ones are reported and left out. Never throws. */
export function loadModules(
  files: ReadonlyMap<VaultPath, string>,
  schemas: SchemaSet,
  issues: DataIssue[],
): ReadonlyMap<string, ModuleManifest> {
  const modules = new Map<string, ModuleManifest>();
  for (const [path, text] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const folder = MODULE_FILE.exec(path)?.[1];
    if (folder === undefined) continue;
    const invalid = (message: string, location: { line?: number; field?: string } = {}) =>
      issues.push(issue("framework.module-invalid", path, message, location));

    const parsed = parseYamlMapping(text);
    if (!parsed.ok) {
      invalid(parsed.message, { ...(parsed.line !== undefined ? { line: parsed.line } : {}) });
      continue;
    }
    const schema = schemas.framework.get(MODULE_SCHEMA);
    if (schema === undefined) {
      invalid("Framework schema .lares/schemas/framework/module.schema.json is missing");
      continue;
    }
    const violations = schema.validate(parsed.value);
    for (const v of violations)
      invalid(`${v.pointer || "/"}: ${v.message}`, { ...(v.field !== undefined ? { field: v.field } : {}) });
    if (violations.length > 0) continue;

    const name = parsed.value["name"] as string;
    if (name !== folder) {
      invalid(`Module name "${name}" must match its folder "${folder}"`, { field: "name" });
      continue;
    }
    const depends = (parsed.value["depends"] as string[] | undefined) ?? [];
    modules.set(name, { name, path, depends: new Set(depends) });
  }
  return modules;
}
