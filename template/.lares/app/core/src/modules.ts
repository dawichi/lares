/**
 * Installed module manifests: `.lares/modules/<name>/module.yaml` (ADR 0015, proposed; spec/modules.md),
 * and the checks that installed modules agree with `manifest.yaml` and with the schemas they provide.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { SchemaSet } from "./schemas.ts";
import { satisfies } from "./semver.ts";
import type { VaultPath } from "./vault-path.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const MODULES_ROOT = ".lares/modules/";
const MODULE_SCHEMA = "module";
const MODULE_FILE = /^\.lares\/modules\/([^/]+)\/module\.yaml$/;

export interface ModuleProvides {
  readonly types: readonly string[];
  readonly registries: readonly string[];
  readonly datasets: readonly string[];
}

export interface ModuleManifest {
  readonly name: string;
  readonly path: VaultPath;
  readonly version: string;
  /** Compatible Lares versions (a semver range). */
  readonly lares: string;
  readonly provides: ModuleProvides;
  /** Modules this module may reference (cross-module foreign keys). */
  readonly depends: ReadonlySet<string>;
}

/** Builds the manifest record from a schema-valid `module.yaml` mapping. */
export function moduleFromYaml(
  name: string,
  path: VaultPath,
  value: Readonly<Record<string, unknown>>,
): ModuleManifest {
  const provides = (value["provides"] ?? {}) as Partial<Record<keyof ModuleProvides, string[]>>;
  return {
    name,
    path,
    version: value["version"] as string,
    lares: value["lares"] as string,
    provides: { types: provides.types ?? [], registries: provides.registries ?? [], datasets: provides.datasets ?? [] },
    depends: new Set((value["depends"] as string[] | undefined) ?? []),
  };
}

/**
 * Installed modules must agree with `manifest.yaml` (same names and versions), be compatible with the
 * installed Lares version, and have every schema they provide. In a vault with a manifest, every namespaced
 * schema (`<module>.<name>`) must belong to an installed module. Vaults without a manifest skip these checks
 * (doctor already warns that the manifest is missing).
 */
export function checkInstalledModules(
  manifest: Readonly<Record<string, unknown>> | null,
  manifestPath: VaultPath,
  modules: ReadonlyMap<string, ModuleManifest>,
  schemas: SchemaSet,
  issues: DataIssue[],
): void {
  if (manifest === null) return;
  const listed = new Map<string, string>();
  for (const entry of (manifest["modules"] as { name: string; version: string }[] | undefined) ?? []) {
    listed.set(entry.name, entry.version);
  }
  for (const [name, version] of listed) {
    const installed = modules.get(name);
    if (installed === undefined) {
      issues.push(
        issue(
          "framework.module-mismatch",
          manifestPath,
          `Module "${name}" is listed but ${moduleManifestPath(name)} is missing or invalid`,
          { field: "modules" },
        ),
      );
    } else if (installed.version !== version) {
      issues.push(
        issue(
          "framework.module-mismatch",
          installed.path,
          `Version ${installed.version} differs from ${version} in manifest.yaml`,
          { field: "version" },
        ),
      );
    }
  }
  const laresVersion = typeof manifest["lares"] === "string" ? manifest["lares"] : null;
  for (const module of modules.values()) {
    if (!listed.has(module.name)) {
      issues.push(
        issue(
          "framework.module-mismatch",
          module.path,
          `Module "${module.name}" is installed but not listed in manifest.yaml`,
        ),
      );
    }
    if (laresVersion !== null && satisfies(laresVersion, module.lares) === false) {
      issues.push(
        issue(
          "framework.module-incompatible",
          module.path,
          `Requires Lares ${module.lares}; this vault runs ${laresVersion}`,
          { field: "lares" },
        ),
      );
    }
    const kinds: [keyof ModuleProvides, ReadonlyMap<string, unknown>][] = [
      ["types", schemas.types],
      ["registries", schemas.registries],
      ["datasets", schemas.datasets],
    ];
    for (const [kind, installedSchemas] of kinds) {
      for (const short of module.provides[kind]) {
        if (!installedSchemas.has(`${module.name}.${short}`)) {
          issues.push(
            issue(
              "framework.module-provides-missing",
              module.path,
              `provides.${kind} lists "${short}", but ${module.name}.${short} is not installed`,
              { field: "provides" },
            ),
          );
        }
      }
    }
  }
  const declaredIn = new Map<string, VaultPath>(
    [...schemas.datasets.values()].map((d) => [d.resource.name, d.declaredIn]),
  );
  for (const name of [...schemas.types.keys(), ...schemas.registries.keys(), ...schemas.datasets.keys()]) {
    if (!name.includes(".") || modules.has(moduleOf(name))) continue;
    issues.push(
      issue(
        "schema.unknown-module",
        declaredIn.get(name) ?? manifestPath,
        `"${name}" belongs to module "${moduleOf(name)}", which is not installed`,
      ),
    );
  }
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
    modules.set(name, moduleFromYaml(name, path, parsed.value));
  }
  return modules;
}
