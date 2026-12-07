/**
 * Declarative dashboard views (LARES-042): `.lares/views/<name>.view.yaml`, a Vega-Lite chart over one
 * dataset or registry. Specified in spec/views.md; validated against `.lares/schemas/framework/view.schema.json`.
 * Charts never load data or navigate: `url`, `href`, `loader`, `data` and `datasets` are refused anywhere in
 * the chart, and Lares supplies the rows.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { SchemaSet } from "./schemas.ts";
import type { DatasetRecord, RegistryRecord } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";
import { parseYamlMapping } from "./yaml-file.ts";

export const VIEWS_ROOT = ".lares/views/";
const VIEW_FILE = /^\.lares\/views\/([a-z0-9]+(?:-[a-z0-9]+)*)\.view\.yaml$/;
/** Keys a chart may not contain at any depth: data loading, navigation, and Lares-supplied data. */
export const FORBIDDEN_CHART_KEYS = ["url", "href", "loader", "data", "datasets"] as const;

export type ViewPlacement = "page" | { readonly area: string };
export type ViewSource = { readonly dataset: string } | { readonly registry: string };

export interface ViewRecord {
  readonly name: string;
  readonly path: VaultPath;
  readonly title: string;
  readonly description?: string;
  readonly placement: ViewPlacement;
  readonly source: ViewSource;
  /** A Vega-Lite spec without data. */
  readonly chart: Readonly<Record<string, unknown>>;
}

export function isViewFile(path: string): boolean {
  return VIEW_FILE.test(path);
}

function forbiddenKeys(value: unknown, pointer = ""): string[] {
  if (value === null || typeof value !== "object") return [];
  const found: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const at = `${pointer}/${key}`;
    if (!Array.isArray(value) && (FORBIDDEN_CHART_KEYS as readonly string[]).includes(key)) found.push(at);
    found.push(...forbiddenKeys(child, at));
  }
  return found;
}

/** Reads every view file. Invalid views are reported and left out. */
export function readViews(
  files: ReadonlyMap<VaultPath, string>,
  schemas: SchemaSet,
  sources: { readonly datasets: ReadonlyMap<string, DatasetRecord>; readonly registries: readonly RegistryRecord[] },
  issues: DataIssue[],
): ViewRecord[] {
  const views: ViewRecord[] = [];
  const schema = schemas.framework.get("view");
  for (const [path, text] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const name = VIEW_FILE.exec(path)?.[1];
    if (name === undefined) continue;
    const parsed = parseYamlMapping(text);
    if (!parsed.ok) {
      issues.push(issue("view.invalid", path, parsed.message, { line: parsed.line }));
      continue;
    }
    if (schema === undefined) {
      issues.push(issue("view.invalid", path, "Framework schema .lares/schemas/framework/view.schema.json is missing"));
      continue;
    }
    const violations = schema.validate(parsed.value);
    const forbidden = forbiddenKeys(parsed.value["chart"], "/chart");
    for (const v of violations) issues.push(issue("view.invalid", path, `${v.pointer || "/"}: ${v.message}`));
    for (const at of forbidden) {
      issues.push(
        issue("view.invalid", path, `${at}: not allowed in a chart (Lares supplies the data; no loading or links)`),
      );
    }
    if (violations.length > 0 || forbidden.length > 0) continue;
    const view = parsed.value as unknown as Omit<ViewRecord, "name" | "path">;
    const source = view.source;
    const known =
      "dataset" in source
        ? sources.datasets.has(source.dataset)
        : sources.registries.some((r) => r.schema === source.registry);
    if (!known) {
      const what = "dataset" in source ? `dataset "${source.dataset}"` : `registry "${source.registry}"`;
      issues.push(issue("view.unknown-source", path, `The view's source ${what} does not exist in this vault`));
      continue;
    }
    views.push({ name, path, ...view });
  }
  return views;
}

export type ChartRow = Record<string, string | number | boolean | null>;

/**
 * The source's valid rows as chart data. Numbers become JavaScript numbers for display only; the exact
 * decimals stay in the data views and in `derived/`. Absent values are null. Invalid rows are left out.
 */
export function viewRows(
  view: ViewRecord,
  sources: { readonly datasets: ReadonlyMap<string, DatasetRecord>; readonly registries: readonly RegistryRecord[] },
): ChartRow[] {
  const source = view.source;
  if ("dataset" in source) {
    const dataset = sources.datasets.get(source.dataset);
    if (dataset === undefined || dataset.rows === null) return [];
    const fields = dataset.resource.schema.fields;
    return dataset.rows.map((row) => {
      const out: ChartRow = {};
      for (const field of fields) {
        const v = row.values.get(field.name);
        out[field.name] =
          v === undefined
            ? null
            : v.type === "integer" || v.type === "number"
              ? Number(v.key)
              : v.type === "boolean"
                ? v.value
                : v.key;
      }
      return out;
    });
  }
  const registry = sources.registries.find((r) => r.schema === source.registry);
  if (registry === undefined) return [];
  return registry.rows.map((row) => {
    const out: ChartRow = {};
    for (const header of registry.headers) out[header] = row.cells[header] ?? null;
    return out;
  });
}
