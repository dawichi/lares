/**
 * Daily: the page left open all day. Today, late deadlines and the coming week; beside them (below them in a narrow
 * window) follow-ups, tracker tickets and the inbox. Every list is capped and can be expanded. Read only.
 */
import { type AgendaItem, agenda, contextEntries, externalLink } from "@lares/core";
import ArrowUpRight from "lucide-react/icons/arrow-up-right";
import { type ReactNode, useId, useMemo, useState } from "react";
import { AreaIcon } from "../components/AreaIcon.tsx";
import { PageHeader } from "../components/common.tsx";
import { LinkChip } from "../components/LinkChip.tsx";
import { PromptButton } from "../components/PromptDialog.tsx";
import { StatusBadge } from "../components/StatusChip.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import { addDays, relative } from "../dates.ts";
import { sourceKind } from "../lib/agenda-model.ts";
import { dailyAgenda, inboxNotes, lookupTickets, type Ticket, type TicketSet, ticketSets } from "../lib/daily-model.ts";
import { areas } from "../lib/vault-model.ts";
import { href } from "../router.ts";
import { useDates } from "../settings.tsx";
import type { VaultState } from "../vault.tsx";
import { ItemSheet } from "./ItemSheet.tsx";

const LINK = "inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline";
const ROW = "px-4 py-3";
const EMPTY = "p-4 text-sm leading-relaxed text-muted-foreground";

/** A list that shows its first `limit` rows until asked for the rest. */
function Capped<T>(props: {
  readonly items: readonly T[];
  readonly limit: number;
  readonly label: string;
  readonly row: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const id = useId();
  const shown = all ? props.items : props.items.slice(0, props.limit);
  return (
    <>
      <ul id={id} className="divide-y">
        {shown.map((item) => props.row(item))}
      </ul>
      {props.items.length > props.limit && (
        <div className="border-t px-2 py-1.5">
          <Button variant="ghost" size="sm" aria-expanded={all} aria-controls={id} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${props.items.length}`}
            <span className="sr-only"> {props.label}</span>
          </Button>
        </div>
      )}
    </>
  );
}

function Section(props: {
  readonly id: string;
  readonly title: string;
  readonly count?: number;
  readonly tone?: "danger" | "neutral";
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby={props.id} className="min-w-0 scroll-mt-16">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id={props.id} tabIndex={-1} className="flex scroll-mt-16 items-center gap-2 text-sm font-semibold">
          {props.title}
          {props.count !== undefined && <Badge tone={props.tone ?? "neutral"}>{props.count}</Badge>}
        </h2>
        {props.aside}
      </div>
      {props.children}
    </section>
  );
}

/** Scrolls to a section and moves focus there. Not an anchor link: the hash is the dashboard's route. */
function jump(id: string) {
  const heading = document.getElementById(id);
  heading?.scrollIntoView({ block: "start" });
  heading?.focus({ preventScroll: true });
}

function AgendaList(props: {
  readonly items: readonly AgendaItem[];
  readonly today: string;
  readonly label: string;
  readonly empty?: string;
  readonly late?: boolean;
  readonly open: (item: AgendaItem) => void;
}) {
  const dates = useDates();
  const meta = (item: AgendaItem) =>
    [
      item.area,
      item.status === "waiting"
        ? "Waiting"
        : sourceKind(item) === "loop"
          ? "Review"
          : item.status === undefined
            ? "Event"
            : "Due",
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Card className="overflow-hidden">
      {props.items.length === 0 && <p className={EMPTY}>{props.empty}</p>}
      <Capped
        items={props.items}
        limit={5}
        label={props.label}
        row={(item) => (
          <li key={item.key}>
            <button
              type="button"
              className={`flex w-full items-center gap-3 text-left hover:bg-accent focus-visible:bg-accent ${ROW}`}
              onClick={() => props.open(item)}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm leading-snug font-medium break-words">{item.title}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{meta(item)}</span>
              </span>
              <span className="tabular shrink-0 text-right text-xs text-muted-foreground">
                {item.date === props.today ? (
                  (item.time ?? "Today")
                ) : (
                  <>
                    <span className={props.late === true ? "block text-destructive" : "block"}>
                      {relative(props.today, item.date)}
                    </span>
                    <span className="block">
                      {dates.date(item.date, { year: false })}
                      {item.time !== undefined && ` · ${item.time}`}
                    </span>
                  </>
                )}
              </span>
            </button>
          </li>
        )}
      />
    </Card>
  );
}

function TicketCard(props: { readonly set: TicketSet; readonly query: string }) {
  const { set, query } = props;
  const dates = useDates();
  const found = lookupTickets(set, query);
  const current = set.tickets.filter((t) => t.current);
  const checked = [...new Set((query.trim() ? found : current).map((t) => t.checked).filter(Boolean))].sort();
  const table = set.kind === "dataset" ? href({ view: "data", kind: "dataset", name: set.name }) : null;
  const short = (date: string) => dates.date(date, { weekday: false, year: false });

  const row = (ticket: Ticket) => {
    const link = externalLink(ticket.url);
    return (
      <li key={ticket.line} className={ROW}>
        <a
          className="block text-sm leading-snug font-medium break-words hover:text-primary hover:underline"
          href={
            ticket.path !== undefined
              ? href({ view: "note", path: ticket.path })
              : href({ view: "data", kind: "dataset", name: set.name, line: ticket.line })
          }
        >
          {ticket.title}
        </a>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {link?.label !== ticket.id && ticket.id !== "" && <span className="font-mono">{ticket.id}</span>}
          {link !== null && <LinkChip link={link} className="mx-0" />}
          <StatusBadge status={ticket.status} open={ticket.current} />
          {checked.length > 1 && ticket.checked !== "" && (
            <span className="ml-auto">checked {short(ticket.checked)}</span>
          )}
        </div>
      </li>
    );
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{set.label}</h3>
          <p className="text-xs text-muted-foreground">
            {current.length} current of {set.tickets.length}
            {checked[0] !== undefined && ` · ${checked.length > 1 ? "oldest check" : "checked"} ${short(checked[0])}`}
          </p>
        </div>
        {table !== null && (
          <a className={LINK} href={table}>
            Full table<span className="sr-only">: {set.label}</span>
            <ArrowUpRight aria-hidden="true" size={14} />
          </a>
        )}
      </div>
      {set.unreadable ? (
        <p className={EMPTY}>This ticket list couldn't be read. See Data issues.</p>
      ) : found.length === 0 ? (
        <p className={EMPTY}>
          {query.trim()
            ? "No ticket here matches."
            : set.tickets.length === 0
              ? "No tickets yet."
              : "Nothing current. Finished tickets are in the full table, or search for one above."}
        </p>
      ) : (
        <Capped key={query} items={found} limit={5} label={set.label} row={row} />
      )}
      {set.invalid > 0 && (
        <a className="block border-t px-4 py-2 text-xs text-warning hover:underline" href={href({ view: "issues" })}>
          {set.invalid} invalid {set.invalid === 1 ? "row" : "rows"} not shown or counted
        </a>
      )}
    </Card>
  );
}

export function Daily({ state }: { readonly state: Extract<VaultState, { kind: "ready" }> }) {
  const { today, snapshot, files } = state;
  const dates = useDates();
  const [selected, select] = useState<AgendaItem | null>(null);
  const [ticketQuery, setTicketQuery] = useState("");
  const day = useMemo(
    () => dailyAgenda(agenda(snapshot, { today, from: today, to: addDays(today, 7) }), today),
    [snapshot, today],
  );
  const entries = useMemo(() => contextEntries(snapshot, files), [snapshot, files]);
  const tickets = useMemo(() => ticketSets(snapshot, entries), [snapshot, entries]);
  const inbox = useMemo(() => inboxNotes(entries), [entries]);
  const recent = areas(snapshot, files)
    .filter((a) => a.updated)
    .sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""))
    .slice(0, 5);
  const currentTickets = tickets.reduce((n, set) => n + set.tickets.filter((t) => t.current).length, 0);
  const jumps: readonly (readonly [string, string, boolean])[] = [
    ["daily-today", `${day.today.length} today`, true],
    ["daily-past-due", `${day.pastDue.length} past due`, day.pastDue.length > 0],
    ["daily-follow-ups", `${day.followUps.length} to review`, day.followUps.length > 0],
    ["daily-tickets", `${currentTickets} current ${currentTickets === 1 ? "ticket" : "tickets"}`, tickets.length > 0],
    ["daily-inbox", `${inbox.length} in inbox`, inbox.length > 0],
  ];
  return (
    <>
      <PageHeader
        title="Daily"
        description={dates.long(today)}
        actions={<PromptButton label="Review with agent" target={{ kind: "daily" }} />}
      />
      {snapshot.issues.length > 0 && (
        <a className="mb-4 block rounded-lg border bg-card p-3 text-sm text-warning" href={href({ view: "issues" })}>
          Check {snapshot.issues.length} data {snapshot.issues.length === 1 ? "issue" : "issues"}. Some items may be
          missing. →
        </a>
      )}
      <nav aria-label="On this page" className="mb-5 flex flex-wrap gap-2">
        {jumps
          .filter(([, , shown]) => shown)
          .map(([id, label]) => (
            <Button key={id} variant="outline" size="sm" onClick={() => jump(id)}>
              <span className={id === "daily-past-due" ? "text-destructive" : undefined}>{label}</span>
            </Button>
          ))}
      </nav>
      <div className="@container">
        <div data-daily="" className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-6">
            <Section id="daily-today" title="Today" count={day.today.length}>
              <AgendaList
                items={day.today}
                today={today}
                label="items for today"
                empty="Your day is clear. Ask your agent to add a date or a follow-up."
                open={select}
              />
            </Section>
            {day.pastDue.length > 0 && (
              <Section id="daily-past-due" title="Past due" count={day.pastDue.length} tone="danger">
                <AgendaList items={day.pastDue} today={today} label="past due items" late open={select} />
              </Section>
            )}
            <Section id="daily-upcoming" title="Next seven days" count={day.upcoming.length}>
              <AgendaList
                items={day.upcoming}
                today={today}
                label="upcoming items"
                empty="Nothing scheduled in the next seven days."
                open={select}
              />
            </Section>
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {day.followUps.length > 0 && (
              <Section id="daily-follow-ups" title="Ready for review" count={day.followUps.length}>
                <AgendaList items={day.followUps} today={today} label="follow-ups" open={select} />
              </Section>
            )}
            {tickets.length > 0 && (
              <Section id="daily-tickets" title="Tickets" count={currentTickets}>
                <div className="flex flex-col gap-3">
                  <Input
                    type="search"
                    aria-label="Look up a ticket"
                    placeholder="Look up a ticket by key, title or status"
                    value={ticketQuery}
                    onChange={(e) => setTicketQuery(e.target.value)}
                  />
                  <p role="status" className="sr-only">
                    {ticketQuery.trim() &&
                      `${tickets.reduce((n, set) => n + lookupTickets(set, ticketQuery).length, 0)} matching tickets`}
                  </p>
                  {tickets.map((set) => (
                    <TicketCard key={`${set.kind}:${set.name}`} set={set} query={ticketQuery} />
                  ))}
                </div>
              </Section>
            )}
            <Section id="daily-inbox" title="Inbox" count={inbox.length}>
              <Card className="overflow-hidden">
                {inbox.length === 0 && <p className={EMPTY}>No unfiled notes. Captured thoughts wait here.</p>}
                <Capped
                  items={inbox}
                  limit={4}
                  label="inbox notes"
                  row={(note) => (
                    <li key={note.path}>
                      <a
                        className={`block hover:bg-accent focus-visible:bg-accent ${ROW}`}
                        href={href({ view: "note", path: note.path })}
                      >
                        <span className="block text-sm font-medium break-words">{note.title}</span>
                        {note.snippet !== "" && (
                          <span className="mt-0.5 line-clamp-2 text-xs break-words text-muted-foreground">
                            {note.snippet}
                          </span>
                        )}
                      </a>
                    </li>
                  )}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
                  <p className="text-xs text-muted-foreground">Raw captures are not shown here.</p>
                  <PromptButton label="Capture a thought" target={{ kind: "capture" }} />
                </div>
              </Card>
            </Section>
            <Section
              id="daily-reference"
              title="Reference"
              aside={
                <a className={LINK} href={href({ view: "knowledge" })}>
                  Browse knowledge
                  <ArrowUpRight aria-hidden="true" size={14} />
                </a>
              }
            >
              <Card className="divide-y overflow-hidden text-sm">
                {recent.length === 0 && <p className={EMPTY}>Areas with an update date are listed here.</p>}
                {recent.map((a) => (
                  <a
                    key={a.name}
                    className={`flex justify-between gap-3 hover:bg-accent focus-visible:bg-accent ${ROW}`}
                    href={href({ view: "areas", area: a.name })}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <AreaIcon icon={a.icon} color={a.color} size={14} />
                      <span className="min-w-0 break-words">{a.title}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {a.updated && dates.date(a.updated, { year: false })}
                    </span>
                  </a>
                ))}
              </Card>
            </Section>
          </div>
        </div>
      </div>
      <ItemSheet item={selected} snapshot={snapshot} files={files} today={today} onClose={() => select(null)} />
    </>
  );
}
