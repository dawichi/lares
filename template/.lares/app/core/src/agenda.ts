/**
 * The agenda (Q-018): every dated thing in the vault, from the fields marked with `lares:agenda` in datasets,
 * registries and typed notes. The core `events` dataset and the `loops` and `reminders` registries are
 * sources like any module field. Pure and deterministic: dates are passed in (TEST-003).
 * `lares today` and the dashboard both read this one query.
 */
import type { AgendaSource, Recurrence } from "./agenda-annotation.ts";
import { RECURRENCES } from "./agenda-annotation.ts";
import { visiblePath, withheld } from "./context.ts";
import { isValidDate, isValidDateTime } from "./dates.ts";
import { checkRegistries } from "./registry-check.ts";
import type { VaultSnapshot } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";

export type IsoDate = string;

export interface AgendaItem {
  /** Stable identity of the record and field (an occurrence adds its date). */
  readonly key: string;
  readonly source: { readonly kind: "dataset" | "registry" | "note"; readonly name: string; readonly field: string };
  readonly path: VaultPath;
  /** 1-based line of the row (datasets, registries); 1 for a note. */
  readonly line: number;
  /** The record's `id` (registries), primary key (datasets), or empty. */
  readonly id: string;
  readonly title: string;
  /** This occurrence's date. */
  readonly date: IsoDate;
  /** Local `HH:MM`, when known. */
  readonly time?: string;
  readonly status?: string;
  /** The status values, in schema order (kanban columns). */
  readonly statuses?: readonly string[];
  /** False when the status is a done value; true when there is no status. */
  readonly open: boolean;
  readonly recurrence?: Recurrence;
  readonly area?: string;
}

export interface AgendaQuery {
  /** Today (YYYY-MM-DD), for overdue items. */
  readonly today: IsoDate;
  /** Inclusive range of occurrences to list. */
  readonly from: IsoDate;
  readonly to: IsoDate;
}

export interface Agenda {
  /** Open, non-recurring, status-bearing items dated before today. */
  readonly overdue: readonly AgendaItem[];
  /** Every occurrence in [from, to], open or done, by date and time. */
  readonly items: readonly AgendaItem[];
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Whole days from `a` to `b` (calendar dates, no time zone involved). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

function utc(d: IsoDate): number {
  return Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
}

function iso(ms: number): IsoDate {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDays(d: IsoDate, days: number): IsoDate {
  return iso(utc(d) + days * 86_400_000);
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The date `months` months after `d`, on the same day or the month's last day when shorter. */
function addMonths(d: IsoDate, months: number): IsoDate {
  const year = Number(d.slice(0, 4));
  const month = Number(d.slice(5, 7)) - 1 + months;
  const y = year + Math.floor(month / 12);
  const m = ((month % 12) + 12) % 12;
  const day = Math.min(Number(d.slice(8, 10)), lastDay(y, m));
  return iso(Date.UTC(y, m, day));
}

/** Occurrence dates of a recurring date within [from, to] (never before the first date). */
export function occurrences(first: IsoDate, recurrence: Recurrence, from: IsoDate, to: IsoDate): IsoDate[] {
  const dates: IsoDate[] = [];
  const start = from > first ? from : first;
  if (start > to) return dates;
  if (recurrence === "weekly") {
    const k = Math.max(0, Math.ceil(daysBetween(first, start) / 7));
    for (let d = addDays(first, k * 7); d <= to; d = addDays(d, 7)) dates.push(d);
    return dates;
  }
  const step = recurrence === "monthly" ? 1 : 12;
  const monthsApart =
    (Number(start.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
    Number(start.slice(5, 7)) -
    Number(first.slice(5, 7));
  // Always step from the first date, so a 31st stays the 31st (or month end) every month.
  for (let k = Math.max(0, Math.floor(monthsApart / step) - 1); ; k++) {
    const d = addMonths(first, k * step);
    if (d > to) break;
    if (d >= start) dates.push(d);
  }
  return dates;
}

interface Base {
  readonly key: string;
  readonly source: AgendaItem["source"];
  readonly path: VaultPath;
  readonly line: number;
  readonly id: string;
  readonly values: (field: string) => string | undefined;
}

/** Turns one record's annotated field into an item at its own date, or null when a value is invalid. */
function baseItem(base: Base, spec: AgendaSource): AgendaItem | null {
  const raw = base.values(spec.field);
  if (raw === undefined || raw === "") return null;
  let date: string;
  let time: string | undefined;
  if (isValidDate(raw)) date = raw;
  else if (isValidDateTime(raw)) {
    // Local time with no time zone: the wall-clock date and time as written; an offset is ignored.
    date = raw.slice(0, 10);
    time = raw.slice(11, 16);
  } else return null;
  if (spec.time !== undefined) {
    const t = base.values(spec.time);
    if (t !== undefined && t !== "") {
      if (!TIME.test(t)) return null;
      time = t;
    }
  }
  let recurrence: Recurrence | undefined;
  if (spec.recurrence !== undefined) {
    const r = base.values(spec.recurrence);
    if (r !== undefined && r !== "") {
      if (!(RECURRENCES as readonly string[]).includes(r)) return null;
      recurrence = r as Recurrence;
    }
  }
  const status = spec.status === undefined ? undefined : base.values(spec.status);
  if (spec.status !== undefined && (status === undefined || status === "")) return null;
  const area = base.values("area");
  return {
    key: base.key,
    source: base.source,
    path: base.path,
    line: base.line,
    id: base.id,
    title: base.values(spec.label) ?? "",
    date,
    ...(time !== undefined ? { time } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(spec.statuses !== undefined ? { statuses: spec.statuses } : {}),
    open: status === undefined || (spec.open ?? []).includes(status),
    ...(recurrence !== undefined ? { recurrence } : {}),
    ...(area !== undefined && area !== "" ? { area } : {}),
  };
}

/** Every annotated record as one item at its own (first) date. Records with errors are skipped: doctor reports them. */
export function agendaRecords(snapshot: VaultSnapshot): AgendaItem[] {
  const items: AgendaItem[] = [];
  const add = (base: Base, specs: readonly AgendaSource[]) => {
    for (const spec of specs) {
      const item = baseItem(
        { ...base, key: `${base.key}#${spec.field}`, source: { ...base.source, field: spec.field } },
        spec,
      );
      if (item !== null) items.push(item);
    }
  };
  // Only errors make a record invalid. A warning (an unknown area icon or color) is cosmetic: the record still counts.
  const invalid = new Set(
    snapshot.issues.filter((i) => i.severity === "error" && i.code === "note.schema-violation").map((i) => i.path),
  );

  for (const dataset of snapshot.datasets.values()) {
    const specs = dataset.resource.agenda;
    if (specs.length === 0 || dataset.rows === null) continue;
    const primaryKey = dataset.resource.schema.primaryKey;
    for (const row of dataset.rows) {
      const values = (field: string) => {
        const v = row.values.get(field);
        return v === undefined ? undefined : v.type === "boolean" ? String(v.value) : v.key;
      };
      const id = primaryKey.map((f) => values(f) ?? "").join("/");
      const source = { kind: "dataset" as const, name: dataset.name, field: "" };
      add({ key: `${dataset.path}:${row.line}`, source, path: dataset.path, line: row.line, id, values }, specs);
    }
  }
  const checks = checkRegistries(snapshot);
  for (const registry of snapshot.registries) {
    const check = checks.get(registry);
    if (check === undefined || !check.readable) continue;
    const specs = snapshot.schemas.agenda.registries.get(registry.schema);
    if (specs === undefined) continue;
    for (const row of registry.rows) {
      if (check.invalid.has(row.line)) continue;
      const values = (field: string) => row.cells[field];
      const source = { kind: "registry" as const, name: registry.schema, field: "" };
      const key = `${registry.path}:${row.line}`;
      add({ key, source, path: registry.path, line: row.line, id: row.cells["id"] ?? "", values }, specs);
    }
  }
  for (const note of snapshot.notes) {
    if (!visiblePath(note.path) || withheld(Object.entries(note.frontmatter))) continue;
    const specs = snapshot.schemas.agenda.types.get(note.type);
    if (specs === undefined || invalid.has(note.path)) continue;
    const values = (field: string) => {
      const v = note.frontmatter[field];
      return typeof v === "string" ? v : v === undefined || v === null ? undefined : String(v);
    };
    const source = { kind: "note" as const, name: note.type, field: "" };
    add({ key: note.path, source, path: note.path, line: 1, id: "", values }, specs);
  }
  return items;
}

const byDate = (a: AgendaItem, b: AgendaItem) =>
  a.date !== b.date
    ? a.date < b.date
      ? -1
      : 1
    : (a.time ?? "") !== (b.time ?? "")
      ? (a.time ?? "") < (b.time ?? "")
        ? -1
        : 1
      : a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0;

export function agenda(snapshot: VaultSnapshot, query: AgendaQuery): Agenda {
  for (const d of [query.today, query.from, query.to]) {
    if (!isValidDate(d)) throw new Error(`agenda: "${d}" is not a calendar date (YYYY-MM-DD)`);
  }
  const overdue: AgendaItem[] = [];
  const items: AgendaItem[] = [];
  for (const record of agendaRecords(snapshot)) {
    if (record.recurrence === undefined) {
      if (record.status !== undefined && record.open && record.date < query.today) overdue.push(record);
      if (record.date >= query.from && record.date <= query.to) items.push(record);
      continue;
    }
    for (const date of occurrences(record.date, record.recurrence, query.from, query.to)) {
      items.push({ ...record, key: `${record.key}@${date}`, date });
    }
  }
  return { overdue: overdue.sort(byDate), items: items.sort(byDate) };
}

/** Status-bearing records grouped by status, in schema order (the kanban). */
export function kanban(
  snapshot: VaultSnapshot,
): { name: string; columns: { status: string; items: AgendaItem[] }[] }[] {
  const boards = new Map<string, { status: string; items: AgendaItem[] }[]>();
  for (const record of agendaRecords(snapshot).sort(byDate)) {
    if (record.status === undefined || record.statuses === undefined) continue;
    const name = record.source.name;
    let columns = boards.get(name);
    if (columns === undefined) {
      columns = record.statuses.map((status) => ({ status, items: [] }));
      boards.set(name, columns);
    }
    columns.find((c) => c.status === record.status)?.items.push(record);
  }
  return [...boards].map(([name, columns]) => ({ name, columns }));
}
