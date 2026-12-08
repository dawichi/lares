/**
 * Module install planner (LARES-030, ADR 0015 proposed; spec/modules.md). Pure: turns a module package
 * (its files, relative to the package root) into the vault files to write. The caller does the I/O.
 *
 * Package layout → vault:
 *   module.yaml, README.md                  → .lares/modules/<name>/…          framework (upstream-owned)
 *   schemas/datasets/<n>.resource.json      → .lares/schemas/datasets/<name>.<n>.resource.json
 *   schemas/types/<n>.schema.json           → .lares/schemas/types/<name>.<n>.schema.json
 *   schemas/registries/<n>.schema.json      → .lares/schemas/registries/<name>.<n>.schema.json
 *   AGENTS.md                               → areas/<name>/AGENTS.md             framework (upstream-owned, merged on upgrade)
 *   skills/<s>/**                           → .lares/skills/<name>-<s>/…         framework
 *   importers/<n>.mapping.yaml              → .lares/modules/<name>/importers/…  framework (declarative only, LARES-050)
 *   scaffold/**                             → areas/<name>/…                    scaffold (user-owned once created;
 *                                                                               `{{install-date}}`-style placeholders filled)
 */
import { parseMapping } from "./import-mapping.ts";
import { compileJsonSchema } from "./json-schema.ts";
import { type ModuleManifest, moduleFromYaml, moduleManifestPath } from "./modules.ts";
import { parseResourceDescriptor } from "./table-schema.ts";
import { type VaultPath, vaultPath } from "./vault-path.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export interface PlannedFile {
  readonly path: VaultPath;
  readonly text: string;
  /**
   * framework: upstream-owned; written on install, merged on upgrade (3-way, LARES-060), tracked in upstream.lock.
   * scaffold: created only when missing, then the user's.
   */
  readonly kind: "framework" | "scaffold";
}

export interface InstallPlan {
  readonly module: ModuleManifest;
  readonly files: readonly PlannedFile[];
  /** Scaffold files skipped because the vault already has them. */
  readonly kept: readonly VaultPath[];
  /** The entry for `manifest.yaml` `modules`. */
  readonly manifestEntry: { readonly name: string; readonly version: string; readonly source: "upstream" | "local" };
}

export type PlanResult =
  | { readonly ok: true; readonly plan: InstallPlan }
  | { readonly ok: false; readonly problems: readonly string[] };

const SKILL_FILE = /^skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(.+)$/;
const IMPORTER_FILE = /^importers\/([a-z0-9]+(?:-[a-z0-9]+)*)\.mapping\.yaml$/;

/** Replaces `{{key}}` placeholders; unknown keys are left as they are. */
export function fillTemplate(text: string, vars: Readonly<Record<string, string>>): string {
  return text.replace(/\{\{([a-z0-9-]+)\}\}/g, (whole, key: string) => vars[key] ?? whole);
}

/** The `name:` in a SKILL.md frontmatter, if any. */
export function skillName(text: string): string | null {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const match = front === undefined ? null : /^name:\s*["']?([^"'\s]+)["']?\s*$/m.exec(front);
  return match?.[1] ?? null;
}

const SCHEMA_FILE = /^schemas\/(types|registries)\/([a-z0-9]+(?:-[a-z0-9]+)*)\.schema\.json$/;
const DATASET_FILE = /^schemas\/datasets\/([a-z0-9]+(?:-[a-z0-9]+)*)\.resource\.json$/;

/**
 * Plans the install of one module package. `moduleSchema` is the framework schema for module.yaml
 * (`.lares/schemas/framework/module.schema.json`); `existing` are the vault paths that already exist.
 */
export function planModuleInstall(
  packageFiles: ReadonlyMap<string, string>,
  moduleSchema: unknown,
  existing: ReadonlySet<string>,
  source: "upstream" | "local" = "upstream",
  /** Values for `{{name}}` placeholders in scaffold files (e.g. `install-date`). */
  vars: Readonly<Record<string, string>> = {},
): PlanResult {
  const problems: string[] = [];
  const yaml = packageFiles.get("module.yaml");
  if (yaml === undefined) return { ok: false, problems: ["module.yaml is missing"] };
  const parsed = parseYamlMapping(yaml);
  if (!parsed.ok) return { ok: false, problems: [`module.yaml: ${parsed.message}`] };
  const compiled = compileJsonSchema(moduleSchema);
  if (!compiled.ok) return { ok: false, problems: [`module schema: ${compiled.message}`] };
  const violations = compiled.schema.validate(parsed.value);
  if (violations.length > 0)
    return { ok: false, problems: violations.map((v) => `module.yaml ${v.pointer || "/"}: ${v.message}`) };

  const name = parsed.value["name"] as string;
  const module = moduleFromYaml(name, moduleManifestPath(name), parsed.value);
  const area = `areas/${name}/`;
  const files: PlannedFile[] = [];
  const kept: VaultPath[] = [];
  const installed = { types: new Set<string>(), registries: new Set<string>(), datasets: new Set<string>() };
  const skillFolders = new Set<string>();

  for (const [rel, text] of [...packageFiles].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (rel === "module.yaml" || rel === "README.md") {
      files.push({ path: vaultPath(`.lares/modules/${name}/${rel}`), text, kind: "framework" });
      continue;
    }
    const dataset = DATASET_FILE.exec(rel);
    if (dataset !== null) {
      const short = dataset[1] as string;
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        problems.push(`${rel}: not valid JSON`);
        continue;
      }
      const { resource, problems: descriptorProblems } = parseResourceDescriptor(json);
      if (resource === null) {
        problems.push(...descriptorProblems.map((p) => `${rel}: ${p}`));
        continue;
      }
      if (resource.name !== `${name}.${short}`)
        problems.push(`${rel}: name must be "${name}.${short}", not "${resource.name}"`);
      if (!resource.path.startsWith(area)) problems.push(`${rel}: path must be inside ${area} (got ${resource.path})`);
      installed.datasets.add(short);
      files.push({
        path: vaultPath(`.lares/schemas/datasets/${name}.${short}.resource.json`),
        text,
        kind: "framework",
      });
      continue;
    }
    const schema = SCHEMA_FILE.exec(rel);
    if (schema !== null) {
      const kind = schema[1] as "types" | "registries";
      installed[kind].add(schema[2] as string);
      files.push({
        path: vaultPath(`.lares/schemas/${kind}/${name}.${schema[2]}.schema.json`),
        text,
        kind: "framework",
      });
      continue;
    }
    if (rel === "AGENTS.md") {
      // Agent instructions must track the module's schemas, so they are upstream-owned (ADR 0015):
      // user edits survive through the upgrade's 3-way merge, and conflicts are surfaced.
      files.push({ path: vaultPath(`${area}AGENTS.md`), text, kind: "framework" });
      continue;
    }
    if (rel.startsWith("scaffold/")) {
      const path = vaultPath(`${area}${rel.slice("scaffold/".length)}`);
      if (rel === "scaffold/AGENTS.md") {
        problems.push(`${rel}: AGENTS.md belongs at the package root (it is an upstream file)`);
        continue;
      }
      if (existing.has(path)) kept.push(path);
      else files.push({ path, text: fillTemplate(text, vars), kind: "scaffold" });
      continue;
    }
    const importer = IMPORTER_FILE.exec(rel);
    if (importer !== null) {
      // Importers are declarative mappings only (ADR 0015 amendment): validated here, run by core's engine.
      const { mapping, problems: found } = parseMapping(text);
      if (mapping === null) problems.push(...found.map((p) => `${rel}: ${p}`));
      else {
        if (mapping.name !== importer[1]) problems.push(`${rel}: name must be "${importer[1]}"`);
        if (!mapping.target.startsWith(`${name}.`)) problems.push(`${rel}: target must be one of ${name}'s datasets`);
      }
      files.push({ path: vaultPath(`.lares/modules/${name}/${rel}`), text, kind: "framework" });
      continue;
    }
    const skill = SKILL_FILE.exec(rel);
    if (skill !== null) {
      // Module skills install as `.lares/skills/<module>-<skill>/`, linked for each agent by /setup (Q-002).
      const folder = `${name}-${skill[1]}`;
      if (skill[2] === "SKILL.md") {
        const declared = skillName(text);
        if (declared !== folder)
          problems.push(`${rel}: frontmatter name must be "${folder}" (got ${declared ?? "none"})`);
        skillFolders.add(folder);
      }
      files.push({ path: vaultPath(`.lares/skills/${folder}/${skill[2]}`), text, kind: "framework" });
      continue;
    }
    problems.push(`${rel}: not part of the supported module layout (spec/modules.md)`);
  }

  for (const file of files) {
    const folder = /^\.lares\/skills\/([^/]+)\//.exec(file.path)?.[1];
    if (folder !== undefined && !skillFolders.has(folder))
      problems.push(`skills/${folder.slice(name.length + 1)}: SKILL.md is missing`);
  }

  for (const kind of ["types", "registries", "datasets"] as const) {
    const declared = new Set(module.provides[kind]);
    for (const short of declared)
      if (!installed[kind].has(short))
        problems.push(`provides.${kind} lists "${short}" but the package has no such file`);
    for (const short of installed[kind])
      if (!declared.has(short)) problems.push(`schemas/${kind}/${short}: not listed in provides.${kind}`);
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, plan: { module, files, kept, manifestEntry: { name, version: module.version, source } } };
}
