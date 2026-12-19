/** What several pages and the sidebar derive from the snapshot: areas, tables and link targets. */
import {
  areaOrder,
  type NoteRecord,
  orderAreas,
  type VaultPath,
  type VaultSnapshot,
  type ViewRecord,
  viewSourceName,
} from "@lares/core";
import { type AreaIconName, type AreaTone, areaIconName, areaTone } from "./area-icon.ts";
import { humanize, type LinkTargets, leadingTitle } from "./vault-links.ts";

const STATUS = /^areas\/([^/]+)\/status\.md$/;

export interface Area {
  readonly name: string;
  readonly title: string;
  readonly note: NoteRecord;
  readonly summary?: string;
  readonly updated?: string;
  /** The declared `icon` and `color` of its `status.md` when they are known values; otherwise absent. */
  readonly icon?: AreaIconName;
  readonly color?: AreaTone;
  readonly views: readonly ViewRecord[];
}

/** The note's Markdown body, after its frontmatter. */
export function noteBody(note: NoteRecord, files: ReadonlyMap<VaultPath, string>): string {
  return (files.get(note.path) ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .slice(note.bodyStartLine - 1)
    .join("\n");
}

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

export function areas(snapshot: VaultSnapshot, files: ReadonlyMap<VaultPath, string>): Area[] {
  const list = snapshot.notes.flatMap((note) => {
    const name = STATUS.exec(note.path)?.[1];
    if (name === undefined) return [];
    const summary = text(note.frontmatter["summary"]);
    const updated = text(note.frontmatter["updated"]);
    const icon = areaIconName(note.frontmatter["icon"]);
    const color = areaTone(note.frontmatter["color"]);
    return [
      {
        name,
        title: leadingTitle(noteBody(note, files)) ?? humanize(name),
        note,
        ...(summary !== undefined ? { summary } : {}),
        ...(updated !== undefined ? { updated } : {}),
        ...(icon !== undefined ? { icon } : {}),
        ...(color !== undefined ? { color } : {}),
        views: snapshot.views.filter((v) => typeof v.placement === "object" && v.placement.area === name),
      },
    ];
  });
  // `dashboard.area_order` first, then alphabetical by title; every area stays (core/src/area-order.ts).
  return orderAreas(list, areaOrder(snapshot.manifest));
}

export interface Table {
  readonly kind: "registry" | "dataset";
  readonly name: string;
  readonly path: string;
  readonly columns: readonly { readonly name: string; readonly type: "text" | "number" | "date" }[];
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
  /** Rows doctor rejected (shown in Data issues, not here). */
  readonly skipped: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

export function tables(snapshot: VaultSnapshot): Table[] {
  const list: Table[] = [];
  for (const registry of snapshot.registries) {
    const rows = registry.rows.map((row) => ({
      line: row.line,
      cells: registry.headers.map((h) => row.cells[h] ?? ""),
    }));
    list.push({
      kind: "registry",
      name: registry.schema,
      path: registry.path,
      // Registry cells are text; a column whose filled cells are all dates sorts and filters as dates.
      columns: registry.headers.map((name, i) => {
        const filled = rows.map((r) => r.cells[i] ?? "").filter((c) => c !== "");
        return { name, type: filled.length > 0 && filled.every((c) => ISO_DATE.test(c)) ? "date" : "text" };
      }),
      rows,
      skipped: snapshot.issues.filter((i) => i.code === "registry.row-invalid" && i.path === registry.path).length,
    });
  }
  for (const dataset of snapshot.datasets.values()) {
    const fields = dataset.resource.schema.fields;
    list.push({
      kind: "dataset",
      name: dataset.name,
      path: dataset.path,
      columns: fields.map((f) => ({
        name: f.name,
        type:
          f.type === "integer" || f.type === "number"
            ? "number"
            : f.type === "date" || f.type === "datetime"
              ? "date"
              : "text",
      })),
      rows: (dataset.rows ?? []).map((row) => ({
        line: row.line,
        cells: fields.map((f) => row.values.get(f.name)?.key ?? ""),
      })),
      skipped: dataset.invalidRows.length,
    });
  }
  return list.sort((a, b) => (a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind === "registry" ? -1 : 1));
}

export function linkTargets(snapshot: VaultSnapshot): LinkTargets {
  return {
    notes: new Set(snapshot.files.filter((f) => f.endsWith(".md"))),
    tables: new Map(tables(snapshot).map((t) => [t.path, { kind: t.kind, name: t.name }])),
  };
}

export const viewSource = (view: ViewRecord) => viewSourceName(view.source);

/** Only normal charts share a row on a wide area page. */
export function viewSpansRow(view: Pick<ViewRecord, "kind" | "size">): boolean {
  return view.kind !== "chart" || view.size === "wide";
}
