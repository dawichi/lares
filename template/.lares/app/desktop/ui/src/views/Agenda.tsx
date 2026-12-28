/**
 * Agenda (spec/ui.md, Views 1): core's agenda query as a list by day, a time board or a month calendar.
 * The default view and range are settings; the source reference of each item is in its row menu.
 */
import { type AgendaItem, agenda, type VaultPath, type VaultSnapshot } from "@lares/core";
import Bell from "lucide-react/icons/bell";
import CalendarClock from "lucide-react/icons/calendar-clock";
import CalendarDays from "lucide-react/icons/calendar-days";
import ChevronLeft from "lucide-react/icons/chevron-left";
import ChevronRight from "lucide-react/icons/chevron-right";
import CircleDot from "lucide-react/icons/circle-dot";
import Copy from "lucide-react/icons/copy";
import Database from "lucide-react/icons/database";
import Ellipsis from "lucide-react/icons/ellipsis";
import Kanban from "lucide-react/icons/kanban";
import List from "lucide-react/icons/list";
import { createContext, type ReactNode, useContext, useState } from "react";
import {
  Empty,
  PageHeader,
  reference,
  SectionTitle,
  Segmented,
  Toolbar,
  useShowReferences,
} from "../components/common.tsx";
import { PromptButton } from "../components/PromptDialog.tsx";
import { statusChip } from "../components/StatusChip.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { useCopy } from "../components/ui/toast.tsx";
import { addDays, addMonths, daysFrom, relative, WEEKDAY_NAMES, weekdayIndex } from "../dates.ts";
import {
  boardColumns,
  byDate,
  monthGrid,
  type SourceKind,
  sourceKind,
  sourceLabel,
  visibleItems,
} from "../lib/agenda-model.ts";
import { rawDataHref } from "../lib/raw-data-route.ts";
import { STATUS_BORDER, statusTone } from "../lib/status.ts";
import { cn } from "../lib/utils.ts";
import { type AgendaMode, href } from "../router.ts";
import { useDates, useSettings } from "../settings.tsx";
import { useVault } from "../vault.tsx";
import { ItemSheet } from "./ItemSheet.tsx";

type Range = "7" | "30" | "90";

const KIND_ICON: Record<SourceKind, typeof Bell> = {
  loop: CircleDot,
  reminder: Bell,
  event: CalendarClock,
  other: CalendarDays,
};

const KIND_COLOUR: Record<SourceKind, string> = {
  loop: "text-primary",
  reminder: "text-warning",
  event: "text-success",
  other: "text-muted-foreground",
};

function SourceIcon(props: { readonly item: AgendaItem; readonly className?: string }) {
  const kind = sourceKind(props.item);
  const Icon = KIND_ICON[kind];
  return <Icon aria-hidden="true" size={15} strokeWidth={1.75} className={cn(KIND_COLOUR[kind], props.className)} />;
}

/** The source type as a tag: the icon, and the name in words (never the colour alone). */
function SourceTag(props: { readonly item: AgendaItem }) {
  return (
    <Badge tone="outline" className="gap-1 font-normal">
      <SourceIcon item={props.item} />
      {sourceLabel(props.item)}
    </Badge>
  );
}

/** The row menu: the source reference (for the agent) and the item's table in Raw data. */
function ItemMenu(props: { readonly item: AgendaItem; readonly className?: string }) {
  const copy = useCopy();
  const { item } = props;
  const ref = reference(item.path, item.line);
  const { state } = useVault();
  const rawData = state.kind === "ready" ? rawDataHref(item, state.snapshot) : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`More for ${item.title}`}
          data-row-menu=""
          className={cn("text-muted-foreground", props.className)}
        >
          <Ellipsis aria-hidden="true" size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="font-mono">{ref}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => copy(ref, "Reference")}>
          <Copy aria-hidden="true" />
          Copy reference
        </DropdownMenuItem>
        {rawData !== null && (
          <DropdownMenuItem asChild>
            <a href={rawData}>
              <Database aria-hidden="true" />
              Open in Raw data
            </a>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The time chip: late or due today. Only status-bearing items can be late. */
function timeChip(item: AgendaItem, today: string, late: boolean): ReactNode {
  if (sourceKind(item) === "loop" && item.open && (late || item.date === today))
    return <Badge tone="outline">{item.status === "waiting" ? "Follow up" : "Review"}</Badge>;
  if (late) {
    const days = -daysFrom(today, item.date);
    return <Badge tone="danger">{days === 1 ? "1 day late" : `${days} days late`}</Badge>;
  }
  if (item.open && item.status !== undefined && item.date === today) return <Badge tone="warning">due today</Badge>;
  return null;
}

/**
 * One row in a fixed grid, so chips line up across rows: an optional lead column (the time, or the due date of an
 * overdue item), the title with its source and area, the time chip, the status chip and the menu.
 */
function Row(props: {
  readonly item: AgendaItem;
  readonly today: string;
  readonly lead?: ReactNode;
  readonly late?: boolean;
}) {
  const { item, today } = props;
  const references = useShowReferences();
  const openItem = useContext(OpenItem);
  const meta = [sourceLabel(item), item.area, item.recurrence].filter(Boolean).join(" · ");
  return (
    <li
      data-agenda-row=""
      className={cn(
        "transition-quick relative grid min-h-(--row) items-center gap-x-3 border-b border-border-faint px-3 last:border-b-0 hover:bg-accent/50",
        props.lead === undefined
          ? "grid-cols-[1rem_minmax(0,1fr)_auto_2rem] sm:grid-cols-[1rem_minmax(0,1fr)_7rem_6.5rem_2rem]"
          : "grid-cols-[5.5rem_1rem_minmax(0,1fr)_auto_2rem] sm:grid-cols-[5.5rem_1rem_minmax(0,1fr)_7rem_6.5rem_2rem]",
        !item.open && "text-muted-foreground",
      )}
    >
      {props.lead !== undefined && <span className="tabular truncate text-xs text-muted-foreground">{props.lead}</span>}
      <SourceIcon item={item} />
      <span className="flex min-w-0 flex-col py-1.5 sm:flex-row sm:items-baseline sm:gap-2">
        {/* The title opens the item sheet; its ::after covers the row, so the whole row is clickable. */}
        <button
          type="button"
          onClick={() => openItem(item)}
          data-open-item=""
          className={cn(
            "truncate text-left outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline",
            !item.open && "line-through",
          )}
        >
          {item.title}
        </button>
        <span className="truncate text-xs text-muted-foreground">
          {meta}
          {references && <span className="ml-2 font-mono">{reference(item.path, item.line)}</span>}
        </span>
      </span>
      <span className="hidden justify-end sm:flex">{timeChip(item, today, props.late === true)}</span>
      <span className="flex justify-end">
        <span className="sm:hidden">{timeChip(item, today, props.late === true)}</span>
        <span className={cn(props.late === true || item.date === today ? "hidden sm:inline-flex" : "inline-flex")}>
          {statusChip(item)}
        </span>
      </span>
      <ItemMenu item={item} className="relative z-[1]" />
    </li>
  );
}

function DayHeading(props: { readonly date: string; readonly today: string; readonly id: string }) {
  const dates = useDates();
  return (
    <h2
      id={props.id}
      className="tabular sticky top-0 z-[5] -mx-1 mb-2 flex items-baseline gap-2 bg-background/95 px-1 py-1.5 text-sm font-semibold"
    >
      {dates.date(props.date)}
      <span className="font-normal text-muted-foreground">{relative(props.today, props.date)}</span>
    </h2>
  );
}

function ListView(props: {
  readonly snapshot: VaultSnapshot;
  readonly today: string;
  readonly range: Range;
  readonly showClosed: boolean;
}) {
  const { snapshot, today } = props;
  const dates = useDates();
  const result = agenda(snapshot, { today, from: today, to: addDays(today, Number(props.range) - 1) });
  const days = byDate(visibleItems(result.items, props.showClosed));
  if (result.overdue.length === 0 && days.size === 0) {
    return (
      <Empty icon={<CalendarDays />} title={`Nothing dated in the next ${props.range} days`}>
        Events go in <code className="font-mono">events.csv</code>, reminders in{" "}
        <code className="font-mono">reminders.md</code>, loops with a review date in{" "}
        <code className="font-mono">loops.md</code>.
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-7">
      {result.overdue.length > 0 && (
        <section aria-labelledby="overdue">
          <h2 id="overdue" className="mb-2 flex items-baseline gap-2 text-sm font-semibold">
            Needs attention <span className="tabular font-normal text-muted-foreground">{result.overdue.length}</span>
          </h2>
          <Card className="overflow-hidden">
            <ul>
              {result.overdue.map((item) => (
                <Row
                  key={item.key}
                  item={item}
                  today={today}
                  late
                  lead={dates.date(item.date, { year: item.date.slice(0, 4) !== today.slice(0, 4) })}
                />
              ))}
            </ul>
          </Card>
        </section>
      )}
      {[...days].map(([date, items]) => {
        // A time column only where the day has timed items, so untimed days don't get an empty gutter.
        const timed = items.some((i) => i.time !== undefined);
        return (
          <section key={date} aria-labelledby={`day-${date}`}>
            <DayHeading id={`day-${date}`} date={date} today={today} />
            <Card className="overflow-hidden">
              <ul>
                {items.map((item) => (
                  <Row key={item.key} item={item} today={today} {...(timed ? { lead: item.time ?? "all day" } : {})} />
                ))}
              </ul>
            </Card>
          </section>
        );
      })}
    </div>
  );
}

function BoardCard(props: { readonly item: AgendaItem; readonly today: string; readonly late: boolean }) {
  const { item, today } = props;
  const dates = useDates();
  const references = useShowReferences();
  const openItem = useContext(OpenItem);
  return (
    <li
      className="transition-quick group relative rounded-lg border bg-card p-3 shadow-xs hover:border-border-strong hover:shadow-md"
      data-board-card=""
    >
      <p className="pr-7 leading-snug font-medium">
        <button
          type="button"
          onClick={() => openItem(item)}
          data-open-item=""
          className="text-left outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline"
        >
          {item.title}
        </button>
      </p>
      <p className="tabular mt-1 text-xs text-muted-foreground">
        {dates.date(item.date, { year: item.date.slice(0, 4) !== today.slice(0, 4) })}
        {item.time !== undefined && ` · ${item.time}`}
        {props.late ? "" : ` · ${relative(today, item.date)}`}
        {item.area !== undefined && ` · ${item.area}`}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <SourceTag item={item} />
        {timeChip(item, today, props.late)}
        {item.status !== undefined && !props.late && (!item.open || item.date !== today) && statusChip(item)}
      </div>
      {references && (
        <p className="mt-1.5 truncate font-mono text-xs text-muted-foreground">{reference(item.path, item.line)}</p>
      )}
      <ItemMenu item={item} className="absolute top-2 right-2 z-[1]" />
    </li>
  );
}

function BoardView(props: {
  readonly snapshot: VaultSnapshot;
  readonly today: string;
  readonly range: Range;
  readonly showClosed: boolean;
}) {
  const { today } = props;
  const result = agenda(props.snapshot, { today, from: today, to: addDays(today, Number(props.range) - 1) });
  const { columns, done } = boardColumns(result, today, props.showClosed);
  return (
    <>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {columns.map((column) => (
          <li key={column.id} data-board-column={column.id}>
            <section
              aria-labelledby={`column-${column.id}`}
              className="flex h-full flex-col rounded-xl border border-border-faint bg-accent/60 p-2"
            >
              <h2
                id={`column-${column.id}`}
                className={cn("flex items-center justify-between px-1.5 pt-1 pb-2 text-sm font-semibold")}
              >
                {column.title}
                <span className="tabular rounded-md bg-card px-1.5 text-xs font-medium text-muted-foreground">
                  {column.items.length}
                </span>
              </h2>
              {column.items.length === 0 ? (
                <p className="px-1.5 pb-2 text-xs text-muted-foreground">Nothing here.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {column.items.map((item) => (
                    <BoardCard key={item.key} item={item} today={today} late={column.id === "overdue"} />
                  ))}
                </ul>
              )}
            </section>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-muted-foreground">
        {props.showClosed ? "Items" : "Open items"} in the next {props.range} days; a recurring item shows its next date
        only.
        {done > 0 && ` ${done} closed ${done === 1 ? "item is" : "items are"} not shown.`}
      </p>
    </>
  );
}

function CalendarView(props: {
  readonly showClosed: boolean;
  readonly snapshot: VaultSnapshot;
  readonly today: string;
}) {
  const { today } = props;
  const dates = useDates();
  const { preferences } = useSettings();
  const weekStart = preferences.week_start;
  const openItem = useContext(OpenItem);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string>(today);
  const weeks = monthGrid(month, weekStart);
  const from = weeks[0]?.[0] ?? `${month}-01`;
  const to = weeks.at(-1)?.at(-1) ?? `${month}-28`;
  const days = byDate(visibleItems(agenda(props.snapshot, { today, from, to }).items, props.showClosed));
  const names = (weeks[0] ?? []).map((d) => WEEKDAY_NAMES[weekdayIndex(d)] ?? "");
  const selectedItems = days.get(selected) ?? [];
  const go = (m: string) => {
    setMonth(m);
    setSelected(m === today.slice(0, 7) ? today : `${m}-01`);
  };
  return (
    <div className="flex flex-col gap-5">
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <h2 className="text-base font-semibold" aria-live="polite">
            {dates.month(month, true)}
          </h2>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => go(today.slice(0, 7))}>
              Today
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => go(addMonths(month, -1))}>
              <ChevronLeft aria-hidden="true" size={16} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => go(addMonths(month, 1))}>
              <ChevronRight aria-hidden="true" size={16} />
            </Button>
          </div>
        </div>
        <table className="w-full table-fixed border-collapse" data-calendar="">
          <caption className="sr-only">{dates.month(month, true)}: select a day to list its items</caption>
          <thead>
            <tr>
              {names.map((name) => (
                <th key={name} scope="col" className="py-2 text-center text-xs font-medium text-muted-foreground">
                  <span aria-hidden="true">{name.slice(0, 3)}</span>
                  <span className="sr-only">{name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const items = days.get(day) ?? [];
                  const inMonth = day.slice(0, 7) === month;
                  const isToday = day === today;
                  const isSelected = day === selected;
                  return (
                    <td
                      key={day}
                      className={cn(
                        "relative h-24 border-t border-r p-0 align-top last:border-r-0 sm:h-28",
                        !inMonth && "bg-muted/30 text-muted-foreground",
                        isSelected && "bg-primary/6",
                      )}
                    >
                      {/* The cell's empty space selects the day; each item pill opens its sheet. */}
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`${dates.date(day)}, ${items.length === 0 ? "nothing" : `${items.length} ${items.length === 1 ? "item" : "items"}`}`}
                        onClick={() => setSelected(day)}
                        data-calendar-day={day}
                        className={cn(
                          "transition-quick absolute inset-0 hover:bg-accent/50",
                          isSelected && "ring-2 ring-primary ring-inset",
                        )}
                      />
                      <div className="pointer-events-none relative flex h-full flex-col items-stretch gap-1 p-1.5">
                        <span
                          className={cn(
                            "tabular flex size-6 items-center justify-center self-end rounded-full text-xs",
                            isToday && "bg-primary font-semibold text-primary-foreground",
                          )}
                        >
                          {Number(day.slice(8))}
                        </span>
                        {items.slice(0, 3).map((item) => (
                          <button
                            type="button"
                            key={item.key}
                            data-calendar-item=""
                            onClick={() => openItem(item)}
                            aria-label={`${item.title}${item.time !== undefined ? `, ${item.time}` : ""}${item.status !== undefined ? `, ${item.status}` : ""}`}
                            className={cn(
                              "transition-quick pointer-events-auto hidden min-w-0 items-center gap-1 truncate rounded border-l-2 bg-card px-1 text-left text-[0.6875rem] leading-4 shadow-xs hover:bg-accent sm:flex",
                              item.status !== undefined
                                ? STATUS_BORDER[statusTone(item.status, item.open)]
                                : "border-transparent",
                              !item.open && "text-muted-foreground line-through",
                            )}
                          >
                            <SourceIcon item={item} className="size-3 shrink-0" />
                            <span className="truncate">
                              {item.time !== undefined && <span className="tabular mr-1">{item.time}</span>}
                              {item.title}
                            </span>
                          </button>
                        ))}
                        {items.length > 3 && (
                          <span className="hidden px-1 text-[0.6875rem] text-muted-foreground sm:block">
                            +{items.length - 3} more
                          </span>
                        )}
                        {items.length > 0 && (
                          <span
                            aria-hidden="true"
                            className="mx-auto mt-auto size-1.5 rounded-full bg-primary sm:hidden"
                          />
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <section aria-labelledby="selected-day">
        <SectionTitle id="selected-day" aside={relative(today, selected)}>
          {dates.date(selected)}
        </SectionTitle>
        {selectedItems.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">
            Nothing on this day.
          </p>
        ) : (
          <Card className="overflow-hidden">
            <ul>
              {selectedItems.map((item) => (
                <Row
                  key={item.key}
                  item={item}
                  today={today}
                  {...(selectedItems.some((i) => i.time !== undefined) ? { lead: item.time ?? "all day" } : {})}
                />
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}

/** Opens the item sheet from any row or card. */
const OpenItem = createContext<(item: AgendaItem) => void>(() => {});

export function AgendaPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly today: string;
  readonly mode: AgendaMode | undefined;
}) {
  const [selected, setSelected] = useState<AgendaItem | null>(null);
  const { preferences } = useSettings();
  const dates = useDates();
  const mode = props.mode ?? preferences.agenda_view;
  const [range, setRange] = useState<Range | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const shownRange = range ?? preferences.agenda_range;
  return (
    <OpenItem.Provider value={setSelected}>
      <PageHeader
        title="Agenda"
        description={<span className="tabular">{dates.long(props.today)}</span>}
        actions={<PromptButton label="Add a date source" target={{ kind: "agenda-source" }} />}
      />
      <Toolbar>
        <Segmented
          label="View"
          value={mode}
          onChange={(m) => {
            window.location.hash = href({ view: "agenda", mode: m });
          }}
          options={[
            { value: "list", label: "List", icon: <List aria-hidden="true" /> },
            { value: "board", label: "Board", icon: <Kanban aria-hidden="true" /> },
            { value: "calendar", label: "Calendar", icon: <CalendarDays aria-hidden="true" /> },
          ]}
        />
        {mode !== "calendar" && (
          <Segmented
            label="Range"
            size="sm"
            value={shownRange}
            onChange={setRange}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
        )}
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showClosed}
            onChange={(event) => setShowClosed(event.currentTarget.checked)}
          />
          Show closed
        </label>
      </Toolbar>
      {mode === "list" ? (
        <ListView showClosed={showClosed} snapshot={props.snapshot} today={props.today} range={shownRange} />
      ) : mode === "board" ? (
        <BoardView showClosed={showClosed} snapshot={props.snapshot} today={props.today} range={shownRange} />
      ) : (
        <CalendarView showClosed={showClosed} snapshot={props.snapshot} today={props.today} />
      )}
      <ItemSheet
        item={selected}
        snapshot={props.snapshot}
        files={props.files}
        today={props.today}
        onClose={() => setSelected(null)}
      />
    </OpenItem.Provider>
  );
}
