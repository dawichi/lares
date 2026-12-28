/** Parses a framework YAML file (manifest, module.yaml): YAML 1.2 core schema, unique keys, a mapping at the root. */
import { isMap, parseDocument, stringify } from "yaml";
import { yamlFailure } from "./frontmatter.ts";
import { normalizeText } from "./text.ts";

export type YamlMappingResult =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly message: string; readonly line?: number };

export function parseYamlMapping(text: string): YamlMappingResult {
  const doc = parseDocument(normalizeText(text), { schema: "core", uniqueKeys: true, prettyErrors: true });
  const error = doc.errors[0];
  if (error !== undefined) {
    const line = error.linePos?.[0].line;
    return { ok: false, message: `Invalid YAML (${error.code})`, ...(line !== undefined ? { line } : {}) };
  }
  if (!isMap(doc.contents)) return { ok: false, message: "Must be a key/value mapping" };
  // Valid syntax can still fail to convert (an alias to no anchor, too many aliases): an invalid file, not a crash.
  try {
    return { ok: true, value: doc.toJS({ maxAliasCount: 100 }) as Record<string, unknown> };
  } catch (error) {
    return { ok: false, message: `Invalid YAML: ${yamlFailure(error)}` };
  }
}

/** Change only release-owned manifest fields, retaining comments and the original local settings. */
export function updateManifestVersions(
  text: string,
  version: string,
  bun: string,
  modules: ReadonlyMap<number, string>,
): string {
  const doc = parseDocument(text, { schema: "core", uniqueKeys: true });
  doc.set("lares", version);
  doc.set("bun", bun);
  for (const [index, moduleVersion] of modules) doc.setIn(["modules", index, "version"], moduleVersion);
  return doc.toString({ lineWidth: 0 });
}

/**
 * Writes a framework YAML file (the manifest) from a value, with the YAML library rather than by hand, so a value
 * like the vault name `123` or `yes` stays a string.
 */
export function stringifyYamlMapping(value: Readonly<Record<string, unknown>>): string {
  return stringify(value, { lineWidth: 0 });
}
