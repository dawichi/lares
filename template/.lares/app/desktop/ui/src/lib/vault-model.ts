/** What several pages and the sidebar derive from the snapshot: areas, tables and link targets. */
import {
  areaOrder,
  checkRegistries,
  type NoteRecord,
  orderAreas,
  unreadableFiles,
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
  /**
   * The area's `status.md` exists but is not a status note the dashboard can read: invalid or untyped frontmatter,
   * an unknown type, or a file that can't be read. The area is still listed, with only its folder name: nothing of
   * the file is shown, because its unreadable frontmatter could mark it private. Data issues says why.
   */
  readonly unreadable?: true;
}

/** Stand-ins for the status note of an area whose `status.md` can't be read: no fields and no body. */
const PLACEHOLDERS = new WeakSet<NoteRecord>();

/** The note's Markdown body, after its frontmatter. */
export function noteBody(note: NoteRecord, files: ReadonlyMap<VaultPath, string>): string {
  if (PLACEHOLDERS.has(note)) return "";
  return (files.get(note.path) ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .slice(note.bodyStartLine - 1)
    .join("\n");
}

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

export function areas(snapshot: VaultSnapshot, files: ReadonlyMap<VaultPath, string>): Area[] {
  const list: Area[] = snapshot.notes.flatMap((note) => {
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
  // Every `areas/<name>/status.md` is an area, even when it is not a readable status note (#14): the file is listed
  // (or reported unreadable) but has no note record. It keeps its place, with its folder name only.
  const named = new Set(list.map((area) => area.name));
  const present = [...files.keys(), ...unreadableFiles(files).map((file) => file.path)];
  for (const path of present) {
    const name = STATUS.exec(path)?.[1];
    if (name === undefined || named.has(name)) continue;
    named.add(name);
    const note: NoteRecord = { path, type: "", frontmatter: {}, bodyStartLine: 1 };
    PLACEHOLDERS.add(note);
    list.push({
      name,
      title: humanize(name),
      note,
      views: snapshot.views.filter((v) => typeof v.placement === "object" && v.placement.area === name),
      unreadable: true,
    });
  }
  // `dashboard.area_order` first, then alphabetical by title; every area stays (core/src/area-order.ts).
  return orderAreas(list, areaOrder(snapshot.manifest));
}

export interface Table {
  readonly kind: "registry" | "dataset";
  readonly name: string;
  readonly path: string;
  readonly columns: readonly { readonly name: string; readonly type: "text" | "number" | "date" }[];
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
  /** Rows doctor rejects (they are in Data issues), each row counted once however many problems it has. */
  readonly invalid: number;
  /**
   * Whether the invalid rows are among `rows`: a registry is shown as written, every row; a dataset shows only the
   * rows that pass its schema.
   */
  readonly invalidShown: boolean;
  /**
   * The file can't be read as its schema says (a dataset whose header doesn't match or whose file is missing or
   * unreadable; a registry without a required column). A dataset then has no rows; a registry still shows its
   * rows, unchecked. Data issues says why.
   */
  readonly unreadable: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
/** As core reads a registry's numbers: no leading zeros (an id like `007` stays text), no thousands separator. */
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

export function tables(snapshot: VaultSnapshot): Table[] {
  const list: Table[] = [];
  const checks = checkRegistries(snapshot);
  for (const registry of snapshot.registries) {
    const check = checks.get(registry);
    const rows = registry.rows.map((row) => ({
      line: row.line,
      cells: registry.headers.map((h) => row.cells[h] ?? ""),
    }));
    list.push({
      kind: "registry",
      name: registry.schema,
      path: registry.path,
      // Registry cells are text; a column whose filled cells are all dates (or all plain numbers) sorts as such.
      columns: registry.headers.map((name, i) => {
        const filled = rows.map((r) => r.cells[i] ?? "").filter((c) => c !== "");
        const all = (pattern: RegExp) => filled.length > 0 && filled.every((c) => pattern.test(c));
        return { name, type: all(ISO_DATE) ? "date" : all(PLAIN_NUMBER) ? "number" : "text" };
      }),
      rows,
      invalid: check?.invalid.size ?? 0,
      invalidShown: true,
      unreadable: check?.readable === false,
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
      invalid: dataset.invalidRows.length,
      invalidShown: false,
      unreadable: dataset.rows === null,
    });
  }
  // Two registries can share a schema (`loops.md` at the root and in an area): they are two tables, by path.
  const order = (a: Table, b: Table) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  return list.sort((a, b) => (a.kind === b.kind ? order(a, b) : a.kind === "registry" ? -1 : 1));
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
