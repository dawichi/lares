/**
 * What the Daily page shows, derived from the snapshot: the agenda split by urgency, tracker tickets (datasets as
 * the lares-trackers skill lays them out, and typed notes of a ticket type) and the unfiled notes in the inbox. Daily is left open, so tickets and
 * notes are limited to what core's context index allows (`contextEntries`: no private or restricted records).
 * Pure (test/daily-model.test.ts).
 */
import {
  type Agenda,
  type AgendaItem,
  type ContextEntry,
  isValidDate,
  noteFieldValue,
  type VaultSnapshot,
} from "@lares/core";
import { sourceKind } from "./agenda-model.ts";
import { firstLine, searchTerms, stripMarkdown } from "./knowledge-model.ts";
import { statusTone } from "./status.ts";
import { humanize } from "./vault-links.ts";

export interface DailyAgenda {
  readonly today: readonly AgendaItem[];
  /** Late deadlines, reminders and events. */
  readonly pastDue: readonly AgendaItem[];
  /** Loops whose review date has passed: something to check on, not a missed deadline. */
  readonly followUps: readonly AgendaItem[];
  /** Open items after today; a recurring item appears only once on the page. */
  readonly upcoming: readonly AgendaItem[];
}

export function dailyAgenda(result: Agenda, today: string): DailyAgenda {
  const due: AgendaItem[] = [];
  const upcoming: AgendaItem[] = [];
  const series = new Set<string>();
  for (const item of result.items) {
    if (!item.open || item.date < today) continue;
    if (item.recurrence !== undefined) {
      const base = item.key.replace(/@[^@]*$/, "");
      if (item.date !== today && series.has(base)) continue;
      series.add(base);
    }
    (item.date === today ? due : upcoming).push(item);
  }
  return {
    today: due,
    pastDue: result.overdue.filter((i) => sourceKind(i) !== "loop"),
    followUps: result.overdue.filter((i) => sourceKind(i) === "loop"),
    upcoming,
  };
}

export interface Ticket {
  readonly line: number;
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly url: string;
  /** The day the row was last confirmed against the tracker; empty when the dataset doesn't say. */
  readonly checked: string;
  /** A note's path, when the ticket is a typed note (the row opens the note). */
  readonly path?: string;
  /** Not done and not dropped. */
  readonly current: boolean;
}

export interface TicketSet {
  /** Where the tickets live: a tracker dataset's rows, or typed notes (one note per ticket). */
  readonly kind: "dataset" | "notes";
  readonly name: string;
  readonly label: string;
  /** Every valid row: active work first, finished work last. */
  readonly tickets: readonly Ticket[];
  /** Rows the schema rejected (listed in Data issues). */
  readonly invalid: number;
  /** The file is missing or its header doesn't match. */
  readonly unreadable: boolean;
}

const RANK = { open: 0, waiting: 1, pending: 2, done: 3, dropped: 4, late: 0 } as const;
const PRIVATE = /(^|\/)(private|restricted|local-only)\//i;

/**
 * Datasets that follow a tracker: a title and a status, and either "ticket" in the name or the skill's `id`, `url`
 * and `checked` columns. `entries` is the context index of the same snapshot; rows it withholds are left out.
 */
export function ticketSets(snapshot: VaultSnapshot, entries: readonly ContextEntry[]): TicketSet[] {
  const visible = new Set(entries.filter((e) => e.kind === "dataset").map((e) => `${e.path}:${e.line}`));
  return [...snapshot.datasets.values()]
    .flatMap<TicketSet>((dataset) => {
      const fields = new Set(dataset.resource.schema.fields.map((f) => f.name));
      const tracker =
        dataset.name.includes("ticket") ||
        (!dataset.name.includes(".") && ["id", "url", "checked"].every((f) => fields.has(f)));
      if (!tracker || !fields.has("title") || !fields.has("status") || PRIVATE.test(dataset.path)) return [];
      const rows = (dataset.rows ?? []).filter((row) => visible.has(`${dataset.path}:${row.line}`));
      const tickets = rows.map((row) => {
        const cell = (field: string) => row.values.get(field)?.key ?? "";
        const status = cell("status");
        const checked = cell("checked");
        return {
          line: row.line,
          id: cell("id"),
          title: stripMarkdown(cell("title")) || cell("title"),
          status,
          url: cell("url"),
          checked: isValidDate(checked) ? checked : "",
          current: RANK[statusTone(status)] < RANK.done,
        };
      });
      tickets.sort(
        (a, b) =>
          RANK[statusTone(a.status)] - RANK[statusTone(b.status)] || a.id.localeCompare(b.id, "en", { numeric: true }),
      );
      return [
        {
          kind: "dataset" as const,
          name: dataset.name,
          label: humanize(dataset.name),
          tickets,
          invalid: dataset.invalidRows.length,
          unreadable: dataset.rows === null,
        },
      ];
    })
    .concat(noteTicketSets(snapshot, entries))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * Active work kept as typed notes: notes of a type with "ticket" in its name that have a status, one set per type.
 * Like tracker rows, a note is listed only when core's context index allows it (no private or restricted notes).
 */
export function noteTicketSets(snapshot: VaultSnapshot, entries: readonly ContextEntry[]): TicketSet[] {
  const visible = new Map(entries.filter((e) => e.kind === "note").map((e) => [e.path, e]));
  const byType = new Map<string, Ticket[]>();
  for (const note of snapshot.notes) {
    const entry = visible.get(note.path);
    const status = text(note.frontmatter["status"]);
    if (entry === undefined || !note.type.includes("ticket") || status === "") continue;
    const fm = note.frontmatter;
    const title = text(fm["title"]) || entry.title;
    const url = noteFieldValue(fm["url"]);
    const checked = text(fm["checked"] ?? fm["updated"]);
    const id = text(fm["id"] ?? fm["key"] ?? fm["ticket"]);
    const rows = byType.get(note.type) ?? [];
    rows.push({
      line: 1,
      id,
      title: stripMarkdown(title) || title,
      status,
      url: typeof url === "string" ? url : "",
      checked: isValidDate(checked) ? checked : "",
      path: note.path,
      current: RANK[statusTone(status)] < RANK.done,
    });
    byType.set(note.type, rows);
  }
  return [...byType].map(([type, tickets]) => ({
    kind: "notes" as const,
    name: type,
    label: `${humanize(type)} notes`,
    tickets: tickets.sort(
      (a, b) =>
        RANK[statusTone(a.status)] - RANK[statusTone(b.status)] || a.id.localeCompare(b.id, "en", { numeric: true }),
    ),
    invalid: 0,
    unreadable: false,
  }));
}

/** Without a search, current tickets; with one, every ticket whose key, title or status has all the words. */
export function lookupTickets(set: TicketSet, query: string): readonly Ticket[] {
  const terms = searchTerms(query.replace(/-/g, " "));
  if (terms.length === 0) return set.tickets.filter((t) => t.current);
  return set.tickets.filter((t) => {
    const text = searchTerms(`${t.id} ${t.title} ${t.status}`.replace(/-/g, " ")).join(" ");
    return terms.every((term) => text.includes(term));
  });
}

export interface InboxNote {
  readonly path: string;
  readonly title: string;
  readonly snippet: string;
}

/** Eligible unfiled notes: Markdown directly in knowledge/inbox/ that core's context index allows. */
export function inboxNotes(entries: readonly ContextEntry[]): InboxNote[] {
  return entries
    .filter((e) => e.kind === "note" && /^knowledge\/inbox\/[^/]+\.md$/.test(e.path) && !/\/readme\.md$/i.test(e.path))
    .map((e) => ({ path: e.path, title: stripMarkdown(e.title) || e.title, snippet: firstLine(e.text) }));
}
