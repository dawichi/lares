/** Parses a framework YAML file (manifest, module.yaml): YAML 1.2 core schema, unique keys, a mapping at the root. */
import { isMap, parseDocument } from "yaml";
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
  return { ok: true, value: doc.toJS() as Record<string, unknown> };
}
