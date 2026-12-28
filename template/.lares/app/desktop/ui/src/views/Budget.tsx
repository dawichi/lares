/**
 * Budget (LARES-050, spec/finance-ledger.md "Budget view"): finance-ledger's built-in page, a v1 exception
 * (ADR 0015 amendment). Chart first: summary tiles, then per limit (a budget or a category) a bar against it and a
 * trend over the months, with exceptional spending marked and the figure without it. Sub-limits are nested under
 * their budget and add to no total. Details are on hover and in each limit's expandable panel, where a month opens
 * its transactions. Every figure comes from core over the
 * snapshot the read API and allow-list already served; nothing vault-specific is coded here.
 */
import {
  type Budget,
  type BudgetLine,
  type BudgetTransaction,
  budget,
  formatFixed,
  limitMonth,
  netSpending,
  parseDecimal,
  sharedBalances,
  sumDecimals,
  type UnlimitedSpending,
  type VaultSnapshot,
  ZERO,
} from "@lares/core";
import ChevronDown from "lucide-react/icons/chevron-down";
import PiggyBank from "lucide-react/icons/piggy-bank";
import TrendingDown from "lucide-react/icons/trending-down";
import TrendingUp from "lucide-react/icons/trending-up";
import TriangleAlert from "lucide-react/icons/triangle-alert";
import { type ReactNode, useMemo, useState } from "react";
import {
  Empty,
  PageHeader,
  reference,
  SectionTitle,
  Segmented,
  Toolbar,
  useShowReferences,
} from "../components/common.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible.tsx";
import { NativeSelect } from "../components/ui/input.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip.tsx";
import { defaultMonth, monthInitial } from "../dates.ts";
import { cn } from "../lib/utils.ts";
import { useDates } from "../settings.tsx";

export const LEDGER = "finance-ledger";
const TRANSACTIONS = "areas/finance-ledger/data/transactions.csv";

type AccountType = "all" | "personal" | "business";
type Filter = { accountType?: "personal" | "business"; holder?: string };

const num = (value: string) => Number.parseFloat(value) || 0;
const sum = (values: readonly string[]) => formatFixed(sumDecimals(values.map((v) => parseDecimal(v) ?? ZERO)));

/** A transaction's amount as spending: positive for money out, with a plus for a refund or other money back. */
const spendingAmount = (amount: string, currency: string) =>
  `${num(amount) > 0 ? "+" : ""}${money(String(Math.abs(num(amount))), currency)}`;

/** An amount with its currency: `€1,234.50`, or `1234.50 XYZ` when the code isn't one Intl knows. */
function money(amount: string, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(num(amount));
  } catch {
    return `${amount} ${currency}`;
  }
}

function people(snapshot: VaultSnapshot): { id: string; name: string }[] {
  return (snapshot.datasets.get(`${LEDGER}.people`)?.rows ?? []).map((r) => ({
    id: String(r.values.get("id")?.key ?? ""),
    name: String(r.values.get("name")?.key ?? ""),
  }));
}

export interface MonthPoint {
  readonly month: string;
  readonly spent: number;
  /** The exceptional part of `spent`, net of refunds: money back that is marked exceptional lowers it. */
  readonly exceptional: number;
  /** How many exceptional transactions the month has, of either sign. */
  readonly oneOffs: number;
  /** The limit that month; `null` before the first one. */
  readonly limit: number | null;
}

/** Each month's spending and its exceptional part (from core's transactions for that month). */
export function monthPoints(snapshot: VaultSnapshot, line: BudgetLine, filter: Filter): MonthPoint[] {
  return line.months.map((m) => {
    const items = limitMonth(snapshot, line, { month: m.month, ...filter }).filter((t) => t.exceptional);
    return {
      month: m.month,
      spent: num(m.spent),
      exceptional: num(netSpending(items)),
      oneOffs: items.length,
      limit: m.limit === null ? null : num(m.limit),
    };
  });
}

function Tile(props: {
  readonly label: string;
  readonly value: ReactNode;
  readonly detail?: ReactNode;
  readonly children?: ReactNode;
  readonly tone?: "danger" | "warning";
}) {
  return (
    <Card className="flex flex-col gap-1 p-4" data-budget-tile="">
      <p className="text-xs font-medium text-muted-foreground">{props.label}</p>
      <p
        className={cn(
          "tabular text-2xl leading-tight font-semibold tracking-tight",
          props.tone === "danger" && "text-destructive",
          props.tone === "warning" && "text-warning",
        )}
      >
        {props.value}
      </p>
      {props.detail !== undefined && <p className="text-xs text-muted-foreground">{props.detail}</p>}
      {props.children}
    </Card>
  );
}

/** Spent against the limit: the bar fills to the spending, the tick marks the limit, overspend is red. */
function LimitBar(props: { readonly spent: number; readonly limit: number; readonly label: string }) {
  const scale = Math.max(props.spent, props.limit, 0.01);
  const fill = Math.min(props.spent, props.limit) / scale;
  const over = Math.max(0, props.spent - props.limit) / scale;
  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-track" role="img" aria-label={props.label}>
      <div className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${fill * 100}%` }} />
      {over > 0 && (
        <div
          className="absolute inset-y-0 bg-destructive"
          style={{ left: `${fill * 100}%`, width: `${over * 100}%` }}
        />
      )}
      {props.spent > props.limit && (
        <div
          className="absolute inset-y-0 w-0.5 bg-foreground"
          style={{ left: `calc(${(props.limit / scale) * 100}% - 1px)` }}
        />
      )}
    </div>
  );
}

const isOver = (p: MonthPoint) => p.limit !== null && p.spent > p.limit;
const highest = (points: readonly MonthPoint[]) => Math.max(...points.flatMap((p) => [p.spent, p.limit ?? 0]), 0.01);

/** The trend over the months: spending as a line, the limit dashed, exceptional months as warning dots. */
function Sparkline(props: { readonly points: readonly MonthPoint[]; readonly label: string }) {
  const w = 132;
  const h = 36;
  const pad = 3;
  const max = highest(props.points);
  const x = (i: number) => pad + (props.points.length <= 1 ? 0 : (i * (w - 2 * pad)) / (props.points.length - 1));
  const y = (v: number) => h - pad - (v / max) * (h - 2 * pad);
  const path = props.points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.spent).toFixed(1)}`).join("");
  // The limit steps halfway between two months when it changes.
  const half = props.points.length <= 1 ? w / 2 - pad : (w - 2 * pad) / (props.points.length - 1) / 2;
  const limits = props.points
    .map((p, i) => {
      if (p.limit === null) return "";
      const joined = i > 0 && props.points[i - 1]?.limit != null;
      const from = Math.max(pad, x(i) - half).toFixed(1);
      return `${joined ? "L" : "M"}${from},${y(p.limit).toFixed(1)}H${Math.min(w - pad, x(i) + half).toFixed(1)}`;
    })
    .join("");
  const last = props.points.length - 1;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={props.label}
      className="shrink-0 overflow-visible"
    >
      <path
        d={limits}
        fill="none"
        className="stroke-muted-foreground"
        strokeWidth={1}
        strokeDasharray="3 3"
        opacity={0.6}
      />
      <path
        d={path}
        fill="none"
        className="stroke-primary"
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {props.points.map((p, i) =>
        p.oneOffs > 0 ? (
          <circle
            key={p.month}
            cx={x(i)}
            cy={y(p.spent)}
            r={3}
            className="fill-warning stroke-card"
            strokeWidth={1.5}
          />
        ) : null,
      )}
      {last >= 0 && props.points[last] !== undefined && (
        <circle
          cx={x(last)}
          cy={y(props.points[last].spent)}
          r={2.75}
          className={isOver(props.points[last]) ? "fill-destructive" : "fill-primary"}
        />
      )}
    </svg>
  );
}

/** The month bars in a category's details: each month is a button that opens its transactions. */
function MonthBars(props: {
  readonly points: readonly MonthPoint[];
  readonly currency: string;
  readonly open: string | null;
  readonly onOpen: (month: string | null) => void;
}) {
  const dates = useDates();
  const max = highest(props.points);
  return (
    <div>
      <ul className="flex items-end gap-1" aria-label="Spending by month">
        {props.points.map((p) => {
          const pressed = props.open === p.month;
          // Only spending is stacked on the bar: a month whose exceptional rows net to money back has none.
          const marked = Math.max(p.exceptional, 0);
          const regular = p.spent - marked;
          return (
            <li key={p.month} className="relative flex min-w-0 flex-1 flex-col items-center gap-1">
              {p.limit !== null && (
                <span
                  className="pointer-events-none absolute -inset-x-0.5 border-t border-dashed border-muted-foreground/50"
                  style={{ bottom: `calc(1.25rem + ${(p.limit / max) * 6}rem)` }}
                  aria-hidden="true"
                />
              )}
              <button
                type="button"
                aria-pressed={pressed}
                aria-label={`${dates.month(p.month, true)}: ${money(String(p.spent), props.currency)}${p.exceptional > 0 ? `, of which ${money(String(p.exceptional), props.currency)} exceptional` : ""}`}
                onClick={() => props.onOpen(pressed ? null : p.month)}
                className={cn(
                  "transition-quick flex h-24 w-full max-w-9 flex-col justify-end rounded-t-sm outline-none hover:bg-muted focus-visible:outline-2",
                  pressed && "bg-primary/10 ring-1 ring-primary/40",
                )}
              >
                {marked > 0 && (
                  <span className="w-full rounded-t-sm bg-warning" style={{ height: `${(marked / max) * 6}rem` }} />
                )}
                <span
                  className={cn(
                    "w-full",
                    marked > 0 ? "" : "rounded-t-sm",
                    isOver(p) ? "bg-destructive/80" : pressed ? "bg-primary" : "bg-primary/55",
                  )}
                  style={{ height: `${(Math.max(regular, 0) / max) * 6}rem` }}
                />
              </button>
              <span
                className={cn("text-[0.6875rem] text-muted-foreground", pressed && "font-semibold text-foreground")}
              >
                {monthInitial(p.month)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Transactions(props: {
  readonly rows: readonly BudgetTransaction[];
  readonly currency: string;
  /** Names each row's category, for a limit that counts several. */
  readonly categories: boolean;
}) {
  const dates = useDates();
  const references = useShowReferences();
  if (props.rows.length === 0)
    return <p className="px-1 py-2 text-sm text-muted-foreground">No transactions in this month.</p>;
  return (
    <ul data-month-transactions="" className="rounded-lg border">
      {props.rows.map((t) => (
        <li
          key={t.id}
          className="flex min-h-(--row) items-center gap-3 border-b border-border-faint px-3 last:border-b-0"
        >
          <span className="tabular w-24 shrink-0 text-xs text-muted-foreground">
            {dates.date(t.date, { year: false })}
          </span>
          <span className="min-w-0 flex-1 truncate">{t.description}</span>
          {props.categories && (
            <span data-transaction-category="" className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
              {t.category}
            </span>
          )}
          {!t.date.startsWith(t.month) && (
            <span data-counted-month="" className="shrink-0 text-xs text-muted-foreground">
              counts for {dates.month(t.month, true)}
            </span>
          )}
          {references && (
            <span className="hidden font-mono text-xs text-muted-foreground lg:inline">
              {reference(TRANSACTIONS, t.line)}
            </span>
          )}
          {t.exceptional && <Badge tone="warning">exceptional</Badge>}
          {/* Spending as a positive amount; a refund or other money back is marked with a plus. */}
          <span className={cn("tabular w-24 shrink-0 text-right", num(t.amount) > 0 && "text-success")}>
            {spendingAmount(t.amount, props.currency)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Named in the note about spending no limit counts; the rest is a count, and the total covers all of it. */
const UNLIMITED_SHOWN = 5;

/** One sentence per currency: the total, then the largest categories. */
function spendingNotes(label: string, spending: readonly UnlimitedSpending[]): string[] {
  return [...new Set(spending.map((u) => u.currency))].map((currency) => {
    const items = spending.filter((u) => u.currency === currency);
    const named = items.slice(0, UNLIMITED_SHOWN).map((u) => `${u.name} ${money(u.spent, currency)}`);
    const more = items.length - named.length;
    return `${label} this month: ${money(sum(items.map((u) => u.spent)), currency)} (${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}).`;
  });
}

/** What the limits above don't show, so no money of the month is hidden: nothing here is part of the totals. */
function OutsideLimits(props: { readonly result: Budget }) {
  const { unlimited, excluded, uncategorized } = props.result;
  const spent = uncategorized.filter((u) => num(u.spent) !== 0).map((u) => money(u.spent, u.currency));
  const received = uncategorized.filter((u) => num(u.received) !== 0).map((u) => money(u.received, u.currency));
  return (
    <>
      {spendingNotes("Spent outside any limit", unlimited).map((note) => (
        <p key={note} data-unlimited="">
          {note}
        </p>
      ))}
      {spendingNotes("Not budgeted on purpose", excluded).map((note) => (
        <p key={note} data-excluded="">
          {note}
        </p>
      ))}
      {(spent.length > 0 || received.length > 0) && (
        <p data-uncategorized="">
          Without a category this month:{" "}
          {[
            ...(spent.length > 0 ? [`${spent.join(", ")} spent`] : []),
            ...(received.length > 0 ? [`${received.join(", ")} received`] : []),
          ].join("; ")}
          .
        </p>
      )}
    </>
  );
}

const lineKey = (line: BudgetLine) => `${line.source}:${line.id}`;
/** A line and every one inside it. */
const withInside = (line: BudgetLine): BudgetLine[] => [line, ...line.inside.flatMap(withInside)];

function LimitRow(props: {
  readonly line: BudgetLine;
  readonly points: ReadonlyMap<string, readonly MonthPoint[]>;
  readonly month: string;
  readonly rows: (line: BudgetLine, month: string) => BudgetTransaction[];
}) {
  const c = props.line;
  const points = props.points.get(lineKey(c)) ?? [];
  const dates = useDates();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const spent = num(c.spent);
  const limit = num(c.limit);
  const left = limit - spent;
  const exceptional = c.exceptional.length > 0;
  return (
    <li
      {...(c.source === "budget" ? { "data-budget": c.id } : { "data-category": c.id })}
      className="border-b border-border-faint last:border-b-0"
    >
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-4 md:grid-cols-[minmax(9rem,13rem)_minmax(0,1fr)_auto_auto]">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="truncate font-medium">{c.name}</span>
            <span className="flex flex-wrap gap-1">
              {c.over && <Badge tone="danger">over the limit</Badge>}
              {exceptional && <Badge tone="warning">exceptional</Badge>}
            </span>
          </div>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="justify-self-end text-muted-foreground md:order-last">
              Details
              <ChevronDown
                aria-hidden="true"
                size={14}
                className={cn("transition-transform duration-150", expanded && "rotate-180")}
              />
            </Button>
          </CollapsibleTrigger>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={`${c.name}: ${money(c.spent, c.currency)} of ${money(c.limit, c.currency)}. Show details`}
                onClick={() => setExpanded(!expanded)}
                className="col-span-2 flex flex-col gap-1.5 rounded-md text-left outline-none focus-visible:outline-2 md:col-span-1"
                data-limit-bar=""
              >
                <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
                  <span className="tabular font-medium">
                    {money(c.spent, c.currency)}{" "}
                    <span className="font-normal text-muted-foreground">of {money(c.limit, c.currency)}</span>
                  </span>
                  <span className={cn("tabular text-xs", left < 0 ? "text-destructive" : "text-muted-foreground")}>
                    {left >= 0 ? `${money(String(left), c.currency)} left` : `${money(String(-left), c.currency)} over`}
                  </span>
                </div>
                <LimitBar
                  spent={spent}
                  limit={limit}
                  label={`${c.name}: ${money(c.spent, c.currency)} of a ${money(c.limit, c.currency)} limit`}
                />
              </button>
            </TooltipTrigger>
            <TooltipContent className="tabular">
              Monthly average: 3 months {money(c.average3, c.currency)} · 6 months {money(c.average6, c.currency)} · all{" "}
              {money(c.averageAll, c.currency)}
            </TooltipContent>
          </Tooltip>
          <div className="col-span-2 hidden md:col-span-1 md:block">
            <Sparkline points={points} label={`${c.name} by month, up to ${dates.month(props.month, true)}`} />
          </div>
        </div>
        {exceptional && (
          <p className="-mt-1 px-5 pb-4 text-[0.8125rem]" data-exceptional="">
            <TriangleAlert aria-hidden="true" size={14} className="mr-1.5 inline -translate-y-px text-warning" />
            Includes {c.exceptional.map((t) => `${t.description} (${spendingAmount(t.amount, c.currency)})`).join(", ")}
            . <span className="text-muted-foreground">This month without it:</span>{" "}
            <span className="tabular font-medium">{money(c.spentWithoutExceptional, c.currency)}</span>
          </p>
        )}
        <CollapsibleContent>
          <div className="flex flex-col gap-4 border-t bg-muted/30 px-5 py-4">
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_14rem]">
              <MonthBars points={points} currency={c.currency} open={open} onOpen={setOpen} />
              <dl className="tabular grid grid-cols-[1fr_auto] content-start gap-x-4 gap-y-1 text-[0.8125rem]">
                <dt className="text-muted-foreground">Limit</dt>
                <dd>{money(c.limit, c.currency)}</dd>
                <dt className="text-muted-foreground">3-month average</dt>
                <dd>{money(c.average3, c.currency)}</dd>
                <dt className="text-muted-foreground">6-month average</dt>
                <dd>{money(c.average6, c.currency)}</dd>
                <dt className="text-muted-foreground">All-time average</dt>
                <dd>{money(c.averageAll, c.currency)}</dd>
              </dl>
            </div>
            {open === null ? (
              <p className="text-xs text-muted-foreground">Select a month to list its transactions.</p>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium">{dates.month(open, true)}</p>
                <Transactions rows={props.rows(c, open)} currency={c.currency} categories={c.source === "budget"} />
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
      {c.inside.length > 0 && (
        <div className="mb-3 ml-5 border-l-2 border-border">
          <ul data-inside="" aria-label={`Inside ${c.name}`}>
            {c.inside.map((line) => (
              <LimitRow key={lineKey(line)} line={line} points={props.points} month={props.month} rows={props.rows} />
            ))}
          </ul>
          {num(c.rest) !== 0 && (
            <p data-rest="" className="tabular px-5 py-2 text-[0.8125rem] text-muted-foreground">
              Everything else in {c.name}: {money(c.rest, c.currency)}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function Legend() {
  return (
    <span className="inline-flex items-center gap-3">
      <span className="inline-flex items-center gap-1">
        <span aria-hidden="true" className="inline-block h-0 w-4 border-t border-dashed border-muted-foreground" />{" "}
        limit
      </span>
      <span className="inline-flex items-center gap-1">
        <span aria-hidden="true" className="size-2 rounded-full bg-warning" /> exceptional
      </span>
    </span>
  );
}

export function BudgetPage(props: { readonly snapshot: VaultSnapshot; readonly today: string }) {
  const { snapshot } = props;
  const dates = useDates();
  const [type, setType] = useState<AccountType>("all");
  const [holder, setHolder] = useState("");
  const base = budget(snapshot, { month: props.today.slice(0, 7) });
  const [month, setMonth] = useState(() => defaultMonth(base.availableMonths, props.today));
  const filter = useMemo<Filter>(
    () => ({ ...(type !== "all" ? { accountType: type } : {}), ...(holder !== "" ? { holder } : {}) }),
    [type, holder],
  );
  const result = useMemo(
    () => (month === undefined ? null : budget(snapshot, { month, ...filter })),
    [snapshot, month, filter],
  );
  const points = useMemo(
    () =>
      new Map(
        (result?.lines ?? []).flatMap(withInside).map((line) => [lineKey(line), monthPoints(snapshot, line, filter)]),
      ),
    [snapshot, result, filter],
  );
  const shared = month === undefined ? [] : sharedBalances(snapshot, month);
  const names = new Map(people(snapshot).map((p) => [p.id, p.name]));
  const accountNames = new Map(
    (snapshot.datasets.get(`${LEDGER}.accounts`)?.rows ?? []).map((r) => [
      String(r.values.get("id")?.key ?? ""),
      String(r.values.get("name")?.key ?? ""),
    ]),
  );

  const header = (
    <PageHeader
      title="Budget"
      description={
        month === undefined
          ? "No transactions yet"
          : `${dates.month(month, true)}, without transfers between your accounts`
      }
    />
  );
  if (month === undefined || result === null) {
    return (
      <>
        {header}
        <Empty icon={<PiggyBank />} title="No transactions yet">
          Record them in <code className="font-mono">areas/finance-ledger/data/transactions.csv</code> or import a
          statement with <code className="font-mono">lares import</code>.
        </Empty>
      </>
    );
  }

  // Summary tiles in the currency most limits use. Only the outer limits add up: the ones inside are part of them.
  const currencies = new Map<string, number>();
  for (const c of result.lines) currencies.set(c.currency, (currencies.get(c.currency) ?? 0) + 1);
  const currency = [...currencies].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "EUR";
  const inCurrency = result.lines.filter((c) => c.currency === currency);
  const spent = sum(inCurrency.map((c) => c.spent));
  const limit = sum(inCurrency.map((c) => c.limit));
  const average = sum(inCurrency.map((c) => c.average6));
  const everyLine = result.lines.flatMap(withInside);
  const over = everyLine.filter((c) => c.over);
  // Fixed costs apart, when a budget says so. It only splits the list: every figure above includes them.
  const fixed = result.lines.filter((c) => c.kind === "fixed");
  const sections =
    fixed.length === 0
      ? [{ id: "limits", title: "Limits", lines: result.lines }]
      : [
          { id: "variable", title: "Variable", lines: result.lines.filter((c) => c.kind === "variable") },
          { id: "fixed", title: "Fixed", lines: fixed },
        ].filter((section) => section.lines.length > 0);
  const exceptional = inCurrency.flatMap((c) => c.exceptional);
  // Net of refunds, like every other figure, and "without" is what the limits count less it: the lines' own figure.
  const exceptionalTotal = netSpending(exceptional);
  const withoutExceptional = sum(inCurrency.map((c) => c.spentWithoutExceptional));
  const oneOffNoun = exceptional.every((x) => num(x.amount) < 0) ? "expense" : "transaction";
  const change = num(average) > 0 ? (num(spent) - num(average)) / num(average) : 0;

  return (
    <>
      {header}
      <Toolbar>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Month</span>
            <NativeSelect value={month} onChange={(e) => setMonth(e.target.value)}>
              {[...base.availableMonths].reverse().map((m) => (
                <option key={m} value={m}>
                  {dates.month(m, true)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Holder</span>
            <NativeSelect value={holder} onChange={(e) => setHolder(e.target.value)}>
              <option value="">Everyone</option>
              {people(snapshot).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
        <Segmented
          label="Account type"
          size="sm"
          value={type}
          onChange={setType}
          options={[
            { value: "all", label: "All accounts" },
            { value: "personal", label: "Personal" },
            { value: "business", label: "Business" },
          ]}
        />
      </Toolbar>
      {result.lines.length === 0 ? (
        <>
          <Empty icon={<PiggyBank />} title="No limits this month">
            For one category, set <code className="font-mono">monthly_limit</code> and{" "}
            <code className="font-mono">currency</code> in <code className="font-mono">categories.csv</code>. For a
            group of them, add a budget in <code className="font-mono">budgets.csv</code> and its limit in{" "}
            <code className="font-mono">budget-limits.csv</code>.
          </Empty>
          <div className="mt-3 flex flex-col gap-1 text-[0.8125rem] text-muted-foreground">
            <OutsideLimits result={result} />
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-8">
          <section aria-label="Summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Tile
              label="Spent"
              value={money(spent, currency)}
              detail={`of ${money(limit, currency)} across ${inCurrency.length} ${inCurrency.length === 1 ? "limit" : "limits"}`}
            >
              <div className="mt-2">
                <LimitBar
                  spent={num(spent)}
                  limit={num(limit)}
                  label={`${money(spent, currency)} of ${money(limit, currency)}`}
                />
              </div>
            </Tile>
            <Tile
              label="Over the limit"
              value={`${over.length} of ${everyLine.length}`}
              detail={over.length === 0 ? "Everything is within its limit" : over.map((c) => c.name).join(", ")}
              {...(over.length > 0 ? { tone: "danger" as const } : {})}
            />
            <Tile
              label="Against the 6-month average"
              value={
                <span className="inline-flex items-center gap-1.5">
                  {change >= 0 ? (
                    <TrendingUp aria-hidden="true" size={20} />
                  ) : (
                    <TrendingDown aria-hidden="true" size={20} />
                  )}
                  {`${change >= 0 ? "+" : "−"}${Math.abs(Math.round(change * 100))}%`}
                </span>
              }
              detail={`Average ${money(average, currency)} a month`}
            />
            <Tile
              label="Exceptional"
              value={money(exceptionalTotal, currency)}
              detail={
                exceptional.length === 0
                  ? "No one-off expenses this month"
                  : `${exceptional.length} one-off ${oneOffNoun}${exceptional.length === 1 ? "" : "s"}; without: ${money(withoutExceptional, currency)}`
              }
              {...(exceptional.length > 0 ? { tone: "warning" as const } : {})}
            />
          </section>
          <div className="flex flex-col gap-6">
            {sections.map((section, i) => (
              <section key={section.id} aria-labelledby={section.id}>
                <SectionTitle id={section.id} {...(i === 0 ? { aside: <Legend /> } : {})}>
                  {section.title}
                </SectionTitle>
                <Card className="overflow-hidden">
                  <ul>
                    {section.lines.map((line) => (
                      <LimitRow
                        key={lineKey(line)}
                        line={line}
                        points={points}
                        month={month}
                        rows={(l, m) => limitMonth(snapshot, l, { month: m, ...filter })}
                      />
                    ))}
                  </ul>
                </Card>
              </section>
            ))}
            <div className="mt-3 flex flex-col gap-1 text-[0.8125rem] text-muted-foreground">
              {result.jointAccounts.length > 0 && (
                <p role="note" data-joint-note="">
                  Joint accounts shown at full amount, not this holder's share:{" "}
                  {result.jointAccounts.map((id) => accountNames.get(id) ?? id).join(", ")}.
                </p>
              )}
              <OutsideLimits result={result} />
            </div>
          </div>
          {shared.length > 0 && (
            <section aria-labelledby="shared">
              <SectionTitle id="shared">Shared balances at the end of {dates.month(month, true)}</SectionTitle>
              <Card className="overflow-hidden">
                <ul>
                  {shared.map((p) => {
                    const closing = p.months.at(-1)?.closing ?? "0.00";
                    const negative = closing.startsWith("-");
                    const [from, to] = negative ? [p.owedTo, p.owedBy] : [p.owedBy, p.owedTo];
                    return (
                      <li
                        key={`${p.owedTo}-${p.owedBy}`}
                        className="flex min-h-(--row) items-center gap-3 border-b border-border-faint px-5 last:border-b-0"
                      >
                        <span className="min-w-0 flex-1">
                          {names.get(from) ?? from} owes {names.get(to) ?? to}
                        </span>
                        <span className="tabular font-medium">{money(closing.replace(/^-/, ""), currency)}</span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          )}
        </div>
      )}
    </>
  );
}
