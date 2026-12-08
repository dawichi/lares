/** Agenda (spec/ui.md, Views 1): the core agenda query as a list by day, or a board by status. */
import { type AgendaItem, agenda, kanban, type VaultSnapshot } from "@lares/core";
import { useState } from "react";
import { CustomizeButton } from "../components/Customize.tsx";
import { Badge, Empty, PageHeader, Panel, Segmented, SourceRef, type Tone } from "../components/ui.tsx";
import { addDays, daysFrom, relative, weekday } from "../dates.ts";
import { href } from "../router.ts";

const SOURCE_NAMES: Readonly<Record<string, string>> = { loops: "Loop", reminders: "Reminder", events: "Event" };
export const sourceName = (name: string) => SOURCE_NAMES[name] ?? name;
const BOARD_NAMES: Readonly<Record<string, string>> = { loops: "Loops", reminders: "Reminders" };

type Range = "7" | "30" | "90";

function statusTone(item: AgendaItem): Tone {
  return item.status !== undefined && !item.open ? "ok" : "neutral";
}

function Row(props: { readonly item: AgendaItem; readonly today: string; readonly late?: boolean }) {
  const { item, today } = props;
  const dueToday = item.open && item.status !== undefined && item.date === today;
  return (
    <li
      className={`flex h-9 items-center gap-3 border-b border-line px-3 last:border-b-0 ${item.open ? "" : "opacity-60"}`}
    >
      <span className="tabular w-11 shrink-0 font-mono text-xs text-muted">{item.time ?? ""}</span>
      <span className={`min-w-0 flex-1 truncate ${item.open ? "" : "line-through"}`}>{item.title}</span>
      <span className="hidden shrink-0 text-xs text-muted sm:inline">
        {sourceName(item.source.name)}
        {item.area !== undefined ? ` · ${item.area}` : ""}
        {item.recurrence !== undefined ? ` · ${item.recurrence}` : ""}
      </span>
      {props.late === true && <Badge tone="danger">{-daysFrom(today, item.date)} days late</Badge>}
      {dueToday && <Badge tone="warning">due today</Badge>}
      {item.status !== undefined && <Badge tone={statusTone(item)}>{item.status}</Badge>}
      <span className="hidden w-40 shrink-0 text-right md:block">
        <SourceRef path={item.path} line={item.line} />
      </span>
    </li>
  );
}

function ListView(props: { readonly snapshot: VaultSnapshot; readonly today: string; readonly range: Range }) {
  const { snapshot, today } = props;
  const result = agenda(snapshot, { today, from: today, to: addDays(today, Number(props.range) - 1) });
  const days = new Map<string, AgendaItem[]>();
  for (const item of result.items) days.set(item.date, [...(days.get(item.date) ?? []), item]);
  if (result.overdue.length === 0 && days.size === 0) {
    return (
      <Empty>
        Nothing dated in the next {props.range} days. Events go in <code className="font-mono">events.csv</code>,
        reminders in <code className="font-mono">reminders.md</code>, loops with a review date in{" "}
        <code className="font-mono">loops.md</code>.
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {result.overdue.length > 0 && (
        <section aria-labelledby="overdue">
          <h2 id="overdue" className="mb-2 text-sm font-semibold text-danger">
            Overdue ({result.overdue.length})
          </h2>
          <Panel>
            <ul>
              {result.overdue.map((item) => (
                <Row key={item.key} item={item} today={today} late />
              ))}
            </ul>
          </Panel>
        </section>
      )}
      {[...days].map(([date, items]) => (
        <section key={date} aria-labelledby={`day-${date}`}>
          <h2 id={`day-${date}`} className="tabular sticky top-0 z-10 mb-2 bg-bg py-1 text-sm font-semibold">
            {weekday(date)} {date} <span className="font-normal text-muted">· {relative(today, date)}</span>
          </h2>
          <Panel>
            <ul>
              {items.map((item) => (
                <Row key={item.key} item={item} today={today} />
              ))}
            </ul>
          </Panel>
        </section>
      ))}
    </div>
  );
}

function BoardView(props: { readonly snapshot: VaultSnapshot; readonly today: string }) {
  const boards = kanban(props.snapshot);
  if (boards.length === 0) {
    return <Empty>No source with a status yet. Loops and reminders appear here once they have rows.</Empty>;
  }
  return (
    <div className="flex flex-col gap-8">
      {boards.map((board) => (
        <section key={board.name} aria-labelledby={`board-${board.name}`}>
          <h2 id={`board-${board.name}`} className="mb-3 text-xl font-semibold">
            {BOARD_NAMES[board.name] ?? board.name}
          </h2>
          <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
            {board.columns.map((column) => {
              const done = column.items.length > 0 && column.items.every((i) => !i.open);
              return (
                <li key={column.status}>
                  <Panel className="p-3">
                    <h3 className="mb-2 flex items-center justify-between text-xs font-semibold tracking-wide text-muted uppercase">
                      {column.status} <span className="tabular">{column.items.length}</span>
                    </h3>
                    {done ? (
                      <details>
                        <summary className="cursor-pointer text-xs text-muted">Show {column.items.length} done</summary>
                        <Cards items={column.items} today={props.today} />
                      </details>
                    ) : (
                      <Cards items={column.items} today={props.today} />
                    )}
                  </Panel>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Cards(props: { readonly items: readonly AgendaItem[]; readonly today: string }) {
  if (props.items.length === 0) return <p className="text-xs text-muted">None</p>;
  return (
    <ul className="flex flex-col gap-2">
      {props.items.map((item) => {
        const late = item.open && item.recurrence === undefined && item.date < props.today;
        return (
          <li key={item.key} className="rounded-control border border-line bg-bg px-2.5 py-2">
            <p className="leading-snug">{item.title}</p>
            <p className="tabular mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              {item.date} {late && <Badge tone="danger">late</Badge>}
              <SourceRef path={item.path} line={item.line} />
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function AgendaPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly today: string;
  readonly mode: "list" | "board";
}) {
  const [range, setRange] = useState<Range>("30");
  return (
    <>
      <PageHeader
        title="Agenda"
        context={
          <span className="tabular">
            {weekday(props.today)} {props.today}
          </span>
        }
        controls={
          <div className="flex flex-wrap gap-2">
            {props.mode === "list" && (
              <Segmented
                label="Range"
                value={range}
                onChange={setRange}
                options={[
                  { value: "7", label: "7 days" },
                  { value: "30", label: "30 days" },
                  { value: "90", label: "90 days" },
                ]}
              />
            )}
            <Segmented
              label="View"
              value={props.mode}
              onChange={(mode) => {
                window.location.hash = href({ view: "agenda", mode });
              }}
              options={[
                { value: "list", label: "List" },
                { value: "board", label: "Board" },
              ]}
            />
          </div>
        }
      />
      {props.mode === "list" ? (
        <ListView snapshot={props.snapshot} today={props.today} range={range} />
      ) : (
        <BoardView snapshot={props.snapshot} today={props.today} />
      )}
      <div className="mt-8">
        <CustomizeButton label="Add a date source" snapshot={props.snapshot} target={{ kind: "agenda-source" }} />
      </div>
    </>
  );
}
