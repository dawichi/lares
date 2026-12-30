/**
 * Declarative views of every kind (LARES-042, LARES-064, spec/views.md): a Vega-Lite chart, a table, stat tiles
 * or a board, all over one dataset or registry the read API served. The rows come from core (`viewRecords`,
 * `tableModel`, `statModel`, `boardModel`); this module only lays them out and formats values. Table rows and
 * board cards open a record sheet; the dashboard still writes nothing.
 */
import {
  boardModel,
  externalLink,
  type StatValue,
  statModel,
  tableModel,
  type ValueFormat,
  type VaultSnapshot,
  type ViewRecord,
  type ViewRecordRow,
  type ViewValue,
  viewRecords,
  viewRows,
  viewSourceHealth,
} from "@lares/core";
import Copy from "lucide-react/icons/copy";
import FileText from "lucide-react/icons/file-text";
import MessageCircleQuestion from "lucide-react/icons/message-circle-question";
import TrendingDown from "lucide-react/icons/trending-down";
import TrendingUp from "lucide-react/icons/trending-up";
import XIcon from "lucide-react/icons/x";
import { type CSSProperties, lazy, type ReactNode, Suspense, useEffect, useId, useMemo, useState } from "react";
import { Empty, SourceRef, useShowReferences } from "../components/common.tsx";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { LinkChip } from "../components/LinkChip.tsx";
import { PromptDialog } from "../components/PromptDialog.tsx";
import { StatusBadge } from "../components/StatusChip.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../components/ui/sheet.tsx";
import { useCopy } from "../components/ui/toast.tsx";
import { refreshedRecord } from "../lib/open-record.ts";
import {
  badgeOf,
  headlineIndex,
  type RangeText,
  rangeText,
  type StatTone,
  tileFormat,
  toneOf,
  valueScale,
} from "../lib/stat-tiles.ts";
import { STATUS_DOT, statusTone } from "../lib/status.ts";
import { cn } from "../lib/utils.ts";
import { humanize } from "../lib/vault-links.ts";
import { viewSource } from "../lib/vault-model.ts";
import { InlineText, type LinkResolver } from "../markdown.tsx";
import { href } from "../router.ts";
import { useDates, useSettings } from "../settings.tsx";
import { useVault } from "../vault.tsx";
import { History } from "./ItemSheet.tsx";
import { useRowLinks } from "./row-links.ts";

const Chart = lazy(() => import("../chart.tsx"));

type Value = ViewValue | undefined;

/**
 * A view's rows, read once per snapshot: a view's header, its body and its stat tiles all start from the same rows,
 * and a snapshot never changes (a reload builds a new one). A chart gets its own copy: Vega takes ownership of the
 * rows it is given.
 */
const rowsCache = new WeakMap<VaultSnapshot, WeakMap<ViewRecord, ReturnType<typeof viewRows>>>();
function rowsOf(view: ViewRecord, snapshot: VaultSnapshot): ReturnType<typeof viewRows> {
  if (view.kind === "chart") return viewRows(view, snapshot);
  const bySnapshot = rowsCache.get(snapshot) ?? new WeakMap<ViewRecord, ReturnType<typeof viewRows>>();
  rowsCache.set(snapshot, bySnapshot);
  const hit = bySnapshot.get(view);
  if (hit !== undefined) return hit;
  const rows = viewRows(view, snapshot);
  bySnapshot.set(view, rows);
  return rows;
}

/** The note type's schema properties (`status: { enum: … }`, `due: { format: date }`) of a typed-notes source. */
function noteProperties(
  view: ViewRecord,
  snapshot: VaultSnapshot,
): Record<string, { type?: unknown; format?: unknown; enum?: unknown[] }> {
  if (!("notes" in view.source)) return {};
  const properties = snapshot.schemas.types.get(view.source.notes.type)?.source["properties"];
  return properties !== null && typeof properties === "object"
    ? (properties as Record<string, { type?: unknown; format?: unknown; enum?: unknown[] }>)
    : {};
}

/**
 * Each field's type in the view's source: dataset field types, a registry's number columns (core reads a column of
 * plain numbers as numbers), a note type's property types, or text.
 */
function fieldTypes(view: ViewRecord, snapshot: VaultSnapshot): ReadonlyMap<string, string> {
  if ("dataset" in view.source) {
    const fields = snapshot.datasets.get(view.source.dataset)?.resource.schema.fields ?? [];
    return new Map(fields.map((f) => [f.name, f.type]));
  }
  if ("registry" in view.source) {
    const types = new Map<string, string>();
    for (const row of rowsOf(view, snapshot))
      for (const [field, value] of Object.entries(row)) if (typeof value === "number") types.set(field, "number");
    return types;
  }
  return new Map(
    Object.entries(noteProperties(view, snapshot)).flatMap(([name, p]) => {
      const type = p.format === "date" ? "date" : typeof p.type === "string" ? p.type : undefined;
      return type === undefined ? [] : [[name, type] as const];
    }),
  );
}

/** An https value (a ticket's address, a repository) is shown as a link chip (ADR 0020); anything else is text. */
function chipFor(value: unknown) {
  return typeof value === "string" ? externalLink(value) : null;
}

/** The format a value gets when the view doesn't say: money for `_eur`-style fields, dates, numbers, text. */
function autoFormat(field: string, type: string | undefined): { format: ValueFormat; currency?: string } {
  const money = /_(eur|usd|gbp)$/i.exec(field)?.[1];
  if (money !== undefined) return { format: "money", currency: money.toUpperCase() };
  if (type === "date" || type === "datetime") return { format: "date" };
  if (type === "integer") return { format: "integer" };
  if (type === "number") return { format: "number" };
  return { format: "text" };
}

function useFormat() {
  const dates = useDates();
  return useMemo(() => formatterFor(dates), [dates]);
}

function formatterFor(dates: ReturnType<typeof useDates>) {
  return (value: Value, format: ValueFormat, currency = "EUR"): string => {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "object") return value.length === 0 ? "—" : value.join(", ");
    const n = typeof value === "number" ? value : Number(value);
    switch (format) {
      case "money":
        try {
          return new Intl.NumberFormat("en", { style: "currency", currency }).format(n);
        } catch {
          return `${n.toFixed(2)} ${currency}`;
        }
      case "number":
        return Number.isFinite(n) ? n.toLocaleString("en", { maximumFractionDigits: 2 }) : String(value);
      case "integer":
        return Number.isFinite(n) ? Math.round(n).toLocaleString("en") : String(value);
      case "percent":
        return Number.isFinite(n) ? `${n.toLocaleString("en", { maximumFractionDigits: 1 })}%` : String(value);
      case "date":
        return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
          ? dates.date(value, { weekday: false })
          : String(value);
      case "text":
        return String(value);
    }
  };
}

const looksLikeStatus = (field: string) => /^(status|state)$/i.test(field);

/**
 * A value in a table cell, card or sheet: a status badge, a link chip (https only), a list of those, or text. With
 * `links`, the text of a registry's cell is Markdown (a Markdown table's cell is written as such): bold, code,
 * strike and links, resolved from the registry file. A dataset's or a note's value stays literal.
 */
export function ValueView(props: {
  readonly field: string;
  readonly value: Value;
  readonly auto: { readonly format: ValueFormat; readonly currency?: string | undefined };
  readonly format: (value: Value, format: ValueFormat, currency?: string) => string;
  readonly chipClass: string;
  /** Show an https value as plain text and draw no link (the first column of a row that opens a sheet). */
  readonly plain?: boolean;
  /** Read a text value as inline Markdown whose relative links resolve with this (registry rows only). */
  readonly links?: LinkResolver | undefined;
}) {
  const { field, value, auto, format } = props;
  const one = (v: string) => {
    const link = props.plain === true ? null : chipFor(v);
    return looksLikeStatus(field) && v !== "" ? (
      <StatusBadge status={v} />
    ) : link !== null ? (
      <LinkChip link={link} className={props.chipClass} />
    ) : (
      v
    );
  };
  if (typeof value === "object" && value !== null) {
    if (value.length === 0) return <>—</>;
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1" data-value-list="">
        {value.map((v, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a list can repeat a value
          <span key={i} className={chipFor(v) === null ? "rounded-md bg-accent px-1.5 py-px text-xs" : undefined}>
            {one(v)}
          </span>
        ))}
      </span>
    );
  }
  if (typeof value === "string" && value !== "") {
    if (looksLikeStatus(field) || chipFor(value) !== null) return <>{one(value)}</>;
    if (props.links !== undefined && auto.format === "text")
      return <InlineText text={value} links={props.links} plain={props.plain === true} />;
  }
  return <>{format(value, auto.format, auto.currency)}</>;
}

function ChartArea(props: {
  readonly view: ViewRecord;
  readonly rows: ReturnType<typeof viewRows>;
  readonly thumbnail?: boolean;
}) {
  const { preferences } = useSettings();
  if (props.view.chart === undefined) return null;
  return (
    <ErrorBoundary
      fallback={(message) => (
        <p role="alert" className="font-mono text-xs text-destructive">
          The chart couldn't be loaded: {message}
        </p>
      )}
    >
      <Suspense
        fallback={
          <p aria-busy="true" className="text-muted-foreground">
            Loading the chart…
          </p>
        }
      >
        {/* Keyed by theme, so a theme change redraws the chart in the new colours. */}
        <Chart
          key={preferences.theme}
          chart={props.view.chart}
          rows={props.rows}
          {...(props.thumbnail === true ? { thumbnail: true } : {})}
        />
      </Suspense>
    </ErrorBoundary>
  );
}

/** One record of a table or board view: every field, its reference and history, and a prompt for the agent. */
export function RecordSheet(props: {
  readonly view: ViewRecord;
  readonly record: ViewRecordRow | null;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const { state } = useVault();
  const format = useFormat();
  const copy = useCopy();
  const rowLinks = useRowLinks();
  const [asking, setAsking] = useState(false);
  const { record, onClose } = props;
  // A link to another vault page navigates; the sheet closes so the page underneath is the one shown.
  const open = record !== null;
  useEffect(() => {
    if (!open) return;
    window.addEventListener("hashchange", onClose);
    return () => window.removeEventListener("hashchange", onClose);
  }, [open, onClose]);
  const types = state.kind === "ready" ? fieldTypes(props.view, state.snapshot) : new Map<string, string>();
  const reference = record === null ? "" : `${record.path}${record.line > 1 ? `:${record.line}` : ""}`;
  const isNote = "notes" in props.view.source;
  // A Markdown registry's text is Markdown; a dataset's and a note's values are data.
  const markdown = "registry" in props.view.source;
  return (
    <Sheet open={record !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent
        side="right"
        data-record-sheet=""
        className="w-full max-w-md overflow-y-auto border-l bg-card text-card-foreground"
      >
        {record !== null && (
          <div className="flex flex-col gap-6 p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1.5">
                <SheetTitle className="text-xl leading-snug font-semibold">
                  {markdown ? <InlineText text={props.title} plain /> : props.title}
                </SheetTitle>
                <SheetDescription className="font-mono text-[0.8125rem] text-muted-foreground">
                  {props.view.title} · {viewSource(props.view)}
                </SheetDescription>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={props.onClose}>
                <XIcon aria-hidden="true" size={16} />
              </Button>
            </div>
            <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm" data-record-fields="">
              {Object.entries(record.values)
                // A note's path is its reference, below.
                .filter(([field]) => !(isNote && field === "path"))
                .map(([field, value]) => {
                  const auto = autoFormat(field, types.get(field));
                  return (
                    <div key={field} className="contents">
                      <dt className="text-muted-foreground">{humanize(field)}</dt>
                      <dd className={cn("min-w-0 break-words", auto.format !== "text" && "tabular")}>
                        <ValueView
                          field={field}
                          value={value}
                          auto={auto}
                          format={format}
                          chipClass="mx-0"
                          links={markdown ? rowLinks(record.path) : undefined}
                        />
                      </dd>
                    </div>
                  );
                })}
              <div className="contents">
                <dt className="text-muted-foreground">Reference</dt>
                <dd className="font-mono text-[0.8125rem] break-all">{reference}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-2">
              {isNote && (
                <Button variant="outline" size="sm" asChild>
                  <a href={href({ view: "note", path: record.path })} data-open-note="">
                    <FileText aria-hidden="true" size={15} />
                    Open note
                  </a>
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
                <MessageCircleQuestion aria-hidden="true" size={15} />
                Tell me more
              </Button>
              <Button variant="ghost" size="sm" onClick={() => copy(reference, "Reference")}>
                <Copy aria-hidden="true" size={15} />
                Copy reference
              </Button>
            </div>
            <section aria-labelledby="record-history" className="flex flex-col gap-1">
              <h3
                id="record-history"
                className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase"
              >
                Recent changes to {record.path}
              </h3>
              <History path={record.path} />
            </section>
            <PromptDialog
              target={{
                kind: "record",
                path: record.path,
                line: record.line,
                title: props.title,
                view: props.view.title,
              }}
              open={asking}
              onOpenChange={setAsking}
            />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/**
 * A view's table. `compact` is the Views grid's preview. `card` is the table of a stat and table card, in a
 * half-width column: its cells are a little narrower, its text a step smaller (0.8125rem, link chips 0.6875rem)
 * and its text columns wrap at word boundaries, so a table of a few columns shows whole in the card instead of
 * scrolling sideways (a wider one still scrolls in its own box).
 */
function TableKind(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly compact?: boolean;
  readonly card?: boolean;
}) {
  const spec = props.view.table;
  const format = useFormat();
  const rowLinks = useRowLinks();
  const [open, setOpen] = useState<ViewRecordRow | null>(null);
  const records = useMemo(() => viewRecords(props.view, props.snapshot), [props.view, props.snapshot]);
  if (spec === undefined) return null;
  const types = fieldTypes(props.view, props.snapshot);
  // A preview shows a few rows and the first three columns, without groups.
  const { group: _group, ...ungrouped } = spec;
  const model = tableModel(props.compact === true ? { ...ungrouped, limit: 3 } : spec, records);
  const columns = (props.compact === true ? spec.columns.slice(0, 3) : spec.columns).map((c) => {
    const auto = autoFormat(c.field, types.get(c.field));
    return { ...c, format: c.format ?? auto.format, currency: c.currency ?? auto.currency ?? "EUR" };
  });
  const titleField = columns.find((c) => c.format === "text")?.field ?? columns[0]?.field ?? "";
  const detail = spec.detail !== false && props.compact !== true;
  // A refresh gives the open record its new values, or closes it when it is gone (lib/open-record.ts).
  const record = refreshedRecord(open, records, titleField, "notes" in props.view.source);
  if (record !== open) setOpen(record);
  const isNote = "notes" in props.view.source;
  // A Markdown registry's text is Markdown (links resolve from its own file); a dataset's values are data.
  const markdown = "registry" in props.view.source;
  const numeric = (f: ValueFormat) => f === "money" || f === "number" || f === "integer" || f === "percent";
  const rowsOf = (rows: readonly ViewRecordRow[]) =>
    rows.map((row) => (
      // WebKit can stretch a positioned button overlay beyond a table row. Keep the native
      // button for keyboard access and handle clicks on the remaining row surface here.
      <tr
        key={`${row.path}:${row.line}`}
        onClick={
          detail
            ? (event) => {
                if (event.target instanceof Element && !event.target.closest("a, button")) setOpen(row);
              }
            : undefined
        }
        data-view-row=""
        className={cn(
          "transition-quick border-b border-border-faint last:border-b-0",
          detail && "cursor-pointer hover:bg-accent/50",
        )}
      >
        {columns.map((c, i) => {
          const value = row.values[c.field];
          const cell = (
            <ValueView
              field={c.field}
              value={value}
              auto={c}
              format={format}
              chipClass={props.card === true ? "mx-0 text-[0.6875rem]" : "mx-0"}
              plain={i === 0}
              links={markdown ? rowLinks(row.path) : undefined}
            />
          );
          return (
            <td
              key={c.field}
              className={cn(
                "max-w-[24rem] align-middle",
                props.card === true && c.format === "text" ? "break-words whitespace-normal" : "truncate",
                props.compact === true
                  ? "h-6 px-2"
                  : props.card === true
                    ? "h-(--row) px-1.5 text-[0.8125rem] first:pl-3 last:pr-3"
                    : "h-(--row) px-3",
                numeric(c.format) && "tabular text-right",
                c.format === "date" && "tabular whitespace-nowrap",
              )}
            >
              {i === 0 && !detail && isNote && typeof row.values["path"] === "string" ? (
                <a
                  href={href({ view: "note", path: row.path })}
                  data-open-note=""
                  className="max-w-full truncate hover:text-primary hover:underline"
                >
                  {cell}
                </a>
              ) : i === 0 && detail ? (
                <button
                  type="button"
                  onClick={() => setOpen(row)}
                  data-open-record=""
                  className="max-w-full truncate text-left outline-none focus-visible:underline"
                >
                  {cell}
                </button>
              ) : (
                cell
              )}
            </td>
          );
        })}
      </tr>
    ));
  return (
    <div className="flex flex-col gap-2" data-view-table="">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b">
              {columns.map((c) => (
                <th
                  key={c.field}
                  scope="col"
                  className={cn(
                    "text-left align-middle text-[0.6875rem] font-medium tracking-[0.07em] whitespace-nowrap text-muted-foreground uppercase",
                    props.compact === true
                      ? "h-6 px-2 text-[0.5625rem]"
                      : props.card === true
                        ? "h-8 px-1.5 first:pl-3 last:pr-3"
                        : "h-9 px-3",
                    numeric(c.format) && "text-right",
                  )}
                >
                  {c.label ?? humanize(c.field)}
                </th>
              ))}
            </tr>
          </thead>
          {model.groups === null ? (
            <tbody>{rowsOf(model.rows)}</tbody>
          ) : (
            model.groups.map((g) => (
              <tbody key={g.key} data-view-group={g.key}>
                <tr className="bg-muted/60">
                  <th
                    colSpan={columns.length}
                    scope="colgroup"
                    className="px-3 py-1.5 text-left font-mono text-[0.6875rem] font-medium tracking-[0.07em] text-muted-foreground uppercase"
                  >
                    {g.key === "" ? "None" : g.key} · {g.rows.length}
                  </th>
                </tr>
                {rowsOf(g.rows)}
              </tbody>
            ))
          )}
        </table>
      </div>
      {props.compact !== true && (
        <p className="tabular px-3 text-xs text-muted-foreground" data-view-count="">
          {model.rows.length === model.matching
            ? `${model.matching} ${model.matching === 1 ? "row" : "rows"}`
            : `${model.rows.length} of ${model.matching} rows`}
        </p>
      )}
      {model.matching === 0 && <Empty>No row matches this view's filter.</Empty>}
      <RecordSheet
        view={props.view}
        record={record}
        title={record === null ? "" : String(record.values[titleField] ?? props.view.title)}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}

/** One tile's figures: its text is formatted once and shared by the grid tile, the headline and the thumbnail. */
interface StatFigure {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly tone: StatTone | undefined;
  readonly headline: boolean;
  /** The change against the previous period, or the period itself when there is no comparison. */
  readonly delta:
    | { readonly kind: "same"; readonly text: string }
    | { readonly kind: "up" | "down"; readonly text: string }
    | { readonly kind: "period"; readonly text: string }
    | null;
  /** A `per-month` tile's months, as text; null for every other tile and for a `per-month` tile with no range. */
  readonly range: RangeText | null;
}

/** What a stat view's tiles are computed from, once per snapshot and day: core's tile values and the field types. */
interface StatComputation {
  readonly model: readonly StatValue[];
  readonly types: ReadonlyMap<string, string>;
}
const statCache = new WeakMap<
  ViewRecord,
  { readonly snapshot: VaultSnapshot; readonly today: string; readonly computed: StatComputation | null }
>();

/**
 * Core's tile values for a stat view, or null for any other kind of view and for a stat view with no rows. A view's
 * header, its headline and its grid all ask for them in one render: the model is built once and shared.
 */
function statComputation(view: ViewRecord, snapshot: VaultSnapshot, today: string): StatComputation | null {
  const spec = view.stat;
  if (spec === undefined) return null;
  const hit = statCache.get(view);
  if (hit !== undefined && hit.snapshot === snapshot && hit.today === today) return hit.computed;
  const rows = rowsOf(view, snapshot);
  const computed =
    rows.length === 0 ? null : { model: statModel(spec, rows, today), types: fieldTypes(view, snapshot) };
  statCache.set(view, { snapshot, today, computed });
  return computed;
}

/**
 * The tiles of a stat view as text, in the spec's order; null for any other kind of view and for a stat view with no
 * rows (the view says so itself). The headline tile is marked, not moved: the caller decides where it goes.
 */
function useStatFigures(view: ViewRecord, snapshot: VaultSnapshot): readonly StatFigure[] | null {
  const format = useFormat();
  const dates = useDates();
  const { state } = useVault();
  const today = state.kind === "ready" ? state.today : "";
  return useMemo(() => {
    const computed = statComputation(view, snapshot, today);
    if (computed === null) return null;
    const { model, types } = computed;
    const periodLabel = (p: string | undefined) => (p === undefined ? "" : p.length === 7 ? dates.month(p, true) : p);
    const headline = headlineIndex(model);
    const unit = view.stat?.period?.unit ?? "period";
    return model.map((t, i): StatFigure => {
      const auto =
        t.tile.field === undefined ? { format: "integer" as const } : autoFormat(t.tile.field, types.get(t.tile.field));
      const { format: fmt, currency } = tileFormat(t.tile, auto);
      const change = typeof t.value === "number" && typeof t.previous === "number" ? t.value - t.previous : undefined;
      const delta: StatFigure["delta"] =
        change !== undefined
          ? change === 0
            ? { kind: "same", text: `same as the previous ${unit}` }
            : {
                kind: change > 0 ? "up" : "down",
                text: `${change > 0 ? "+" : "−"}${format(Math.abs(change), fmt, currency)} vs previous`,
              }
          : t.period !== undefined
            ? { kind: "period", text: periodLabel(t.period) }
            : null;
      return {
        key: `${i}:${t.label}`,
        label: t.label,
        value: format(t.value, fmt, currency),
        tone: toneOf(t.tile),
        headline: i === headline,
        delta,
        range:
          t.range === undefined || t.range === null
            ? null
            : rangeText(t.range, { month: (m) => dates.month(m), day: (d) => dates.date(d, { weekday: false }) }),
      };
    });
  }, [view, snapshot, today, format, dates]);
}

function StatDelta(props: { readonly figure: StatFigure }) {
  const { delta, range } = props.figure;
  return (
    <>
      {delta !== null && (
        <p data-stat-delta="" className="flex items-center gap-1 font-mono text-[0.6875rem]">
          {(delta.kind === "up" || delta.kind === "down") &&
            (delta.kind === "up" ? (
              <TrendingUp aria-hidden="true" size={13} className="shrink-0" />
            ) : (
              <TrendingDown aria-hidden="true" size={13} className="shrink-0" />
            ))}
          <span>{delta.text}</span>
        </p>
      )}
      {range !== null && (
        <p data-stat-delta="" data-stat-range="" title={range.precise} className="font-mono text-[0.6875rem]">
          <span aria-hidden="true">{range.visible}</span>
          <span className="sr-only">{range.precise}</span>
        </p>
      )}
    </>
  );
}

/** One tile (a list item of the grid, or the headline beside a view's title). Its look is the CSS in styles.css. */
function StatTileFigure(props: { readonly figure: StatFigure; readonly compact?: boolean; readonly large?: boolean }) {
  const { figure } = props;
  const body = (
    <>
      <p data-stat-label="">{figure.label}</p>
      <p
        data-stat-value=""
        {...(props.large === true ? { "data-stat-scale": valueScale(figure.value) } : {})}
        style={{ "--stat-chars": Math.max(1, figure.value.length) } as CSSProperties}
      >
        {figure.value}
      </p>
      {props.compact !== true && <StatDelta figure={figure} />}
    </>
  );
  const attributes = {
    "data-stat-tile": "",
    ...(figure.headline ? { "data-stat-headline": "" } : {}),
    ...(figure.tone !== undefined ? { "data-stat-tone": figure.tone } : {}),
  };
  return props.large === true ? <div {...attributes}>{body}</div> : <li {...attributes}>{body}</li>;
}

/**
 * The tiles of a stat view, in a grid that follows the room the view is given (styles.css): six tiles are three by
 * two when they fit, others up to four across, and a narrow view shrinks to two columns and then one. With
 * `hoistHeadline` the headline tile is not drawn here: the view's header shows it once (`StatHeadline`); without it
 * (a card that has no such header) the headline is the first tile and takes the full row.
 */
function StatKind(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly compact?: boolean;
  readonly hoistHeadline?: boolean;
}) {
  const figures = useStatFigures(props.view, props.snapshot);
  if (figures === null) return null;
  const compact = props.compact === true;
  const ordered = [...figures.filter((f) => f.headline), ...figures.filter((f) => !f.headline)];
  const visible = props.hoistHeadline === true && !compact ? ordered.filter((f) => !f.headline) : ordered;
  // A full view draws every figure the schema validated (at most MAX_STAT_TILES); only the compact card is cut.
  const shown = compact ? visible.slice(0, 2) : visible;
  if (shown.length === 0) return null;
  return (
    <div data-view-stat="">
      <ul
        data-stat-grid=""
        data-stat-count={shown.filter((f) => !f.headline).length}
        {...(compact ? { "data-stat-compact": "" } : {})}
      >
        {shown.map((f) => (
          <StatTileFigure key={f.key} figure={f} compact={compact} />
        ))}
      </ul>
    </div>
  );
}

/**
 * A stat view's headline tile, larger, for the right of the view's header (next to the title and badge), or nothing
 * when the view has none. Its tone and figures are the tile's own; `ViewBody` hides it from the grid to show it once.
 */
export function StatHeadline(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  const figure = useStatFigures(props.view, props.snapshot)?.find((f) => f.headline);
  return figure === undefined ? null : <StatTileFigure figure={figure} large />;
}

/** A view's badge: short plain text beside its title, or nothing. */
export function ViewBadge(props: { readonly view: ViewRecord }) {
  const badge = badgeOf(props.view);
  return badge === undefined ? null : (
    <span
      data-view-badge=""
      className="inline-flex max-w-full items-center rounded-full border border-border-faint bg-muted px-2 py-0.5 text-[0.6875rem] leading-4 font-medium text-muted-foreground"
    >
      <span className="truncate">{badge}</span>
    </span>
  );
}

function enumOrder(view: ViewRecord, snapshot: VaultSnapshot, field: string): string[] {
  if ("dataset" in view.source) {
    const f = snapshot.datasets.get(view.source.dataset)?.resource.schema.fields.find((x) => x.name === field);
    return (f?.constraints?.enum ?? []).map(String);
  }
  if ("notes" in view.source) return (noteProperties(view, snapshot)[field]?.enum ?? []).map(String);
  const schema = snapshot.schemas.registries.get(view.source.registry)?.source["properties"] as
    | Record<string, { enum?: unknown[] }>
    | undefined;
  return (schema?.[field]?.enum ?? []).map(String);
}

function BoardKind(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot; readonly compact?: boolean }) {
  const spec = props.view.board;
  const format = useFormat();
  const [open, setOpen] = useState<ViewRecordRow | null>(null);
  const records = useMemo(() => viewRecords(props.view, props.snapshot), [props.view, props.snapshot]);
  if (spec === undefined) return null;
  const types = fieldTypes(props.view, props.snapshot);
  const model = boardModel(spec, records, enumOrder(props.view, props.snapshot, spec.group));
  // A refresh gives the open record its new values, or closes it when it is gone (lib/open-record.ts).
  const record = refreshedRecord(open, records, spec.title, "notes" in props.view.source);
  if (record !== open) setOpen(record);
  if (props.compact === true) {
    const max = Math.max(1, ...model.columns.map((c) => c.rows.length));
    return (
      <ul className="flex h-full items-end gap-2" data-view-board="">
        {model.columns.map((c) => (
          <li key={c.value} className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex flex-col gap-1 rounded-md border border-border-faint bg-card p-1.5">
              {Array.from({ length: Math.min(c.rows.length, 3) }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholder cards
                <span key={i} aria-hidden="true" className="h-2 rounded-sm bg-accent" />
              ))}
              {c.rows.length === 0 && <span aria-hidden="true" className="h-2" />}
            </span>
            <span className="truncate font-mono text-[0.625rem] text-muted-foreground">
              {c.value || "None"} · {c.rows.length}
            </span>
            <span hidden>{max}</span>
          </li>
        ))}
      </ul>
    );
  }
  const status = looksLikeStatus(spec.group);
  return (
    <>
      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))]" data-view-board="">
        {model.columns.map((c) => (
          <li key={c.value} data-board-group={c.value}>
            <section
              aria-label={c.value || "None"}
              className="flex h-full flex-col rounded-xl border border-border-faint bg-accent/60 p-2"
            >
              <h4 className="flex items-center justify-between gap-2 px-1.5 pt-1 pb-2 text-sm font-semibold">
                <span className="flex items-center gap-2">
                  {status && c.value !== "" && (
                    <span aria-hidden="true" className={cn("size-2 rounded-full", STATUS_DOT[statusTone(c.value)])} />
                  )}
                  {c.value === "" ? "None" : humanize(c.value)}
                </span>
                <span className="tabular rounded-md bg-card px-1.5 text-xs font-medium text-muted-foreground">
                  {c.rows.length}
                </span>
              </h4>
              {c.rows.length === 0 ? (
                <p className="px-1.5 pb-2 text-xs text-muted-foreground">Nothing here.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {c.rows.map((row) => {
                    const title = row.values[spec.title];
                    return (
                      <li
                        key={`${row.path}:${row.line}`}
                        data-board-item=""
                        className="transition-quick relative rounded-lg border bg-card p-3 shadow-xs hover:border-input hover:shadow-md"
                      >
                        <button
                          type="button"
                          onClick={() => setOpen(row)}
                          data-open-record=""
                          className="text-left leading-snug font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline"
                        >
                          {title === null || title === undefined || title === "" ? "Untitled" : String(title)}
                        </button>
                        {spec.subtitle !== undefined && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            <ValueView
                              field={spec.subtitle}
                              value={row.values[spec.subtitle]}
                              auto={autoFormat(spec.subtitle, types.get(spec.subtitle))}
                              format={format}
                              chipClass="relative z-10 mx-0"
                            />
                          </p>
                        )}
                        {(spec.fields ?? []).length > 0 && (
                          <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[0.6875rem] text-muted-foreground">
                            {(spec.fields ?? []).map((f) => {
                              const auto = autoFormat(f, types.get(f));
                              return (
                                <span key={f}>
                                  <ValueView
                                    field={f}
                                    value={row.values[f]}
                                    auto={auto}
                                    format={format}
                                    chipClass="relative z-10 mx-0"
                                  />
                                </span>
                              );
                            })}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </li>
        ))}
      </ul>
      <RecordSheet
        view={props.view}
        record={record}
        title={record === null ? "" : String(record.values[spec.title] ?? props.view.title)}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

const issuesLink = (text: string) => (
  <a className="font-medium text-primary hover:underline" href={href({ view: "issues" })}>
    {text}
  </a>
);

/**
 * What the view leaves out, beside its row count: invalid rows (each counted once) and files that can't be read.
 * A typed-notes view has none: a withheld note is never counted.
 */
function SourceHealthNote(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  const health = useMemo(() => viewSourceHealth(props.view, props.snapshot), [props.view, props.snapshot]);
  const parts = [
    ...(health.skipped > 0
      ? [`${health.skipped.toLocaleString("en")} invalid ${health.skipped === 1 ? "row" : "rows"} skipped`]
      : []),
    ...(health.unreadable.length > 0
      ? [`${health.unreadable.length === 1 ? "1 file" : `${health.unreadable.length} files`} can't be read`]
      : []),
  ];
  if (parts.length === 0) return null;
  return (
    <span data-view-health="">
      {" · "}
      <a className="font-medium text-destructive hover:underline" href={href({ view: "issues" })}>
        {parts.join(" · ")}
      </a>
    </span>
  );
}

/**
 * A view's body, whatever its kind. A stat view's headline tile is the first tile of its grid, unless the caller shows
 * it in the header (`StatHeadline`, as `ViewHeader` does) and says so with `hoistHeadline`, so it is drawn once.
 */
export function ViewBody(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly hoistHeadline?: boolean;
  /** The view is the table of a stat and table card (`TableKind card`). */
  readonly card?: boolean;
}) {
  const rows = useMemo(() => rowsOf(props.view, props.snapshot), [props.view, props.snapshot]);
  const health = useMemo(() => viewSourceHealth(props.view, props.snapshot), [props.view, props.snapshot]);
  if (rows.length === 0) {
    // An empty view says whether its source is empty or can't be read (a schema mismatch is not "no rows").
    if (health.unreadable.length > 0)
      return (
        <Empty title="The source can't be read">
          Its file doesn't match its schema, so the view has no rows. {issuesLink("Data issues")} says what to fix.
        </Empty>
      );
    if (health.skipped > 0)
      return (
        <Empty>
          No valid rows: {health.skipped.toLocaleString("en")} invalid {health.skipped === 1 ? "row is" : "rows are"}{" "}
          skipped. {issuesLink("Data issues")} lists them.
        </Empty>
      );
    return <Empty>The source has no rows yet.</Empty>;
  }
  switch (props.view.kind) {
    case "chart":
      return <ChartArea view={props.view} rows={rows} />;
    case "table":
      return <TableKind view={props.view} snapshot={props.snapshot} {...(props.card === true ? { card: true } : {})} />;
    case "stat":
      return (
        <StatKind
          view={props.view}
          snapshot={props.snapshot}
          {...(props.hoistHeadline === true ? { hoistHeadline: true } : {})}
        />
      );
    case "board":
      return <BoardKind view={props.view} snapshot={props.snapshot} />;
  }
}

/**
 * The header of a view: its title (when `heading`) and badge on the left, with its row count and source under them
 * (unless `source` is false), and on the right the stat headline, when the view has one, then `menu`. A narrow header
 * puts the headline on its own line below, still at the right. `ViewChart` and `StatTableCard` use it, so a view
 * has the same header on its own page, on an area page and in a card. Pair it with `ViewBody hoistHeadline`.
 */
export function ViewHeader(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly heading?: boolean;
  /** The id of the title element, for a section that is labelled by it. */
  readonly headingId?: string;
  /** The title's level: 3 (default) or 4, for a view inside a card. */
  readonly level?: 3 | 4;
  readonly source?: boolean;
  readonly menu?: ReactNode;
}) {
  const references = useShowReferences();
  const count = useMemo(() => rowsOf(props.view, props.snapshot).length, [props.view, props.snapshot]);
  const headline = useStatFigures(props.view, props.snapshot)?.find((f) => f.headline);
  const badge = badgeOf(props.view);
  const Title = props.level === 4 ? "h4" : "h3";
  return (
    <div
      className={cn("mb-3 flex items-start justify-between gap-3", headline !== undefined && "flex-wrap")}
      data-view-header=""
      {...(headline !== undefined ? { "data-view-has-headline": "" } : {})}
    >
      <div className={cn("min-w-0", headline !== undefined ? "min-w-[12rem] flex-1" : "")}>
        {(props.heading === true || badge !== undefined) && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {props.heading === true && (
              <Title
                {...(props.headingId !== undefined ? { id: props.headingId } : {})}
                className={cn("min-w-0", props.level === 4 ? "text-sm font-medium" : "font-semibold")}
              >
                {props.view.title}
              </Title>
            )}
            <ViewBadge view={props.view} />
          </div>
        )}
        {props.source !== false && (
          <p className="text-xs text-muted-foreground">
            {count} {count === 1 ? "row" : "rows"} from {viewSource(props.view)}
            <SourceHealthNote view={props.view} snapshot={props.snapshot} />
            {references && <SourceRef path={props.view.path} className="ml-2" />}
          </p>
        )}
      </div>
      {headline !== undefined ? (
        <div className="ml-auto flex min-w-0 max-w-full items-start gap-2" data-view-header-end="">
          <StatTileFigure figure={headline} large />
          {props.menu}
        </div>
      ) : (
        props.menu
      )}
    </div>
  );
}

/** Keeps one view's render failure in its place; a new snapshot tries again. */
function ViewBoundary(props: {
  readonly title: string;
  readonly snapshot: VaultSnapshot;
  readonly children: ReactNode;
}) {
  return (
    <ErrorBoundary
      resetKey={props.snapshot}
      fallback={(message) => (
        <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-sm font-medium text-destructive">The view "{props.title}" couldn't be shown.</p>
          <p className="mt-1 font-mono text-xs break-all text-muted-foreground">{message}</p>
        </div>
      )}
    >
      {props.children}
    </ErrorBoundary>
  );
}

type ViewChartProps = {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly heading?: boolean;
  readonly menu?: ReactNode;
};

export function ViewChart(props: ViewChartProps) {
  return (
    <ViewBoundary title={props.view.title} snapshot={props.snapshot}>
      <ViewCard {...props} />
    </ViewBoundary>
  );
}

/** One view in a card, with its title, source and an optional menu. Stat views are their tiles, without a card. */
function ViewCard(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly heading?: boolean;
  readonly menu?: ReactNode;
}) {
  const header = (
    <ViewHeader
      view={props.view}
      snapshot={props.snapshot}
      {...(props.heading === true ? { heading: true } : {})}
      menu={props.menu}
    />
  );
  if (props.view.kind === "stat" || props.view.kind === "board") {
    return (
      <div data-view-kind={props.view.kind}>
        {header}
        <ViewBody view={props.view} snapshot={props.snapshot} hoistHeadline />
      </div>
    );
  }
  return (
    <Card className={cn(props.view.kind === "table" ? "pt-5 pb-3" : "p-5")} data-view-kind={props.view.kind}>
      <div className={cn(props.view.kind === "table" && "px-5")}>{header}</div>
      <ViewBody view={props.view} snapshot={props.snapshot} />
    </Card>
  );
}

export function StatTableCard(props: StatTableProps) {
  return (
    <ViewBoundary title={props.stat.title} snapshot={props.snapshot}>
      <StatTableSection {...props} />
    </ViewBoundary>
  );
}

type StatTableProps = {
  readonly stat: ViewRecord;
  readonly table: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly menu?: (view: ViewRecord) => ReactNode;
};

/**
 * A compact card for a `lares-card` block: the stat's title (with its badge and headline) heads the card, its tiles
 * come first and the table follows as a second section under its own title. It carries the same `data-page-*`
 * attributes as `PageCard` (AreaPageBlocks.tsx), so an area page can draw a card block with this one and keep the
 * page's index and tests as they are. `menu` adds a view's own actions next to its title.
 */
function StatTableSection(props: StatTableProps) {
  const heading = useId();
  const tableHeading = useId();
  const { stat, table, snapshot } = props;
  return (
    <section
      aria-labelledby={heading}
      data-page-block={stat.title}
      data-page-kind="view"
      data-page-card=""
      data-page-card-views={`${stat.name} ${table.name}`}
    >
      <Card className="pt-5 pb-3" data-view-kind="card">
        <div className="px-5">
          <ViewHeader
            view={stat}
            snapshot={snapshot}
            heading
            headingId={heading}
            source={false}
            menu={props.menu?.(stat)}
          />
          <div data-page-card-stat={stat.name}>
            <ViewBody view={stat} snapshot={snapshot} hoistHeadline />
          </div>
        </div>
        <section aria-labelledby={tableHeading} className="mt-3 border-t pt-3" data-page-card-table={table.name}>
          <div className="px-5">
            <ViewHeader
              view={table}
              snapshot={snapshot}
              heading
              headingId={tableHeading}
              level={4}
              source={false}
              menu={props.menu?.(table)}
            />
          </div>
          <ViewBody view={table} snapshot={snapshot} card />
        </section>
      </Card>
    </section>
  );
}

/** A small, recognizable preview of a view for the Views grid. */
export function ViewThumb(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  return (
    <ViewBoundary title={props.view.title} snapshot={props.snapshot}>
      <Thumb {...props} />
    </ViewBoundary>
  );
}

function Thumb(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  const rows = useMemo(() => rowsOf(props.view, props.snapshot), [props.view, props.snapshot]);
  const health = useMemo(() => viewSourceHealth(props.view, props.snapshot), [props.view, props.snapshot]);
  if (rows.length === 0)
    return (
      <p className="pt-8 text-center text-xs text-muted-foreground">
        {health.unreadable.length > 0 ? "Source can't be read" : health.skipped > 0 ? "No valid rows" : "No rows yet"}
      </p>
    );
  switch (props.view.kind) {
    case "chart":
      return <ChartArea view={props.view} rows={rows} thumbnail />;
    case "table":
      return (
        <div className="pointer-events-none overflow-hidden rounded-md border border-border-faint bg-card text-[0.6875rem]">
          <TableKind view={props.view} snapshot={props.snapshot} compact />
        </div>
      );
    case "stat":
      return <StatKind view={props.view} snapshot={props.snapshot} compact />;
    case "board":
      return <BoardKind view={props.view} snapshot={props.snapshot} compact />;
  }
}

export function viewKindLabel(view: ViewRecord): string {
  return { chart: "Chart", table: "Table", stat: "Numbers", board: "Board" }[view.kind];
}
