/**
 * Declarative views of every kind (LARES-042, LARES-064, spec/views.md): a Vega-Lite chart, a table, stat tiles
 * or a board, all over one dataset or registry the read API served. The rows come from core (`viewRecords`,
 * `tableModel`, `statModel`, `boardModel`); this module only lays them out and formats values. Table rows and
 * board cards open a record sheet; the dashboard still writes nothing.
 */
import {
  boardModel,
  externalLink,
  statModel,
  tableModel,
  type ValueFormat,
  type VaultSnapshot,
  type ViewRecord,
  type ViewRecordRow,
  type ViewValue,
  viewRecords,
  viewRows,
} from "@lares/core";
import Copy from "lucide-react/icons/copy";
import FileText from "lucide-react/icons/file-text";
import MessageCircleQuestion from "lucide-react/icons/message-circle-question";
import TrendingDown from "lucide-react/icons/trending-down";
import TrendingUp from "lucide-react/icons/trending-up";
import XIcon from "lucide-react/icons/x";
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useState } from "react";
import { Empty, SourceRef, useShowReferences } from "../components/common.tsx";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { LinkChip } from "../components/LinkChip.tsx";
import { PromptDialog } from "../components/PromptDialog.tsx";
import { StatusBadge } from "../components/StatusChip.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../components/ui/sheet.tsx";
import { useCopy } from "../components/ui/toast.tsx";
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

/** Each field's type in the view's source: dataset field types, a note type's property types, or text. */
function fieldTypes(view: ViewRecord, snapshot: VaultSnapshot): ReadonlyMap<string, string> {
  if ("dataset" in view.source) {
    const fields = snapshot.datasets.get(view.source.dataset)?.resource.schema.fields ?? [];
    return new Map(fields.map((f) => [f.name, f.type]));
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

function TableKind(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot; readonly compact?: boolean }) {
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
              chipClass="mx-0"
              plain={i === 0}
              links={markdown ? rowLinks(row.path) : undefined}
            />
          );
          return (
            <td
              key={c.field}
              className={cn(
                "max-w-[24rem] truncate align-middle",
                props.compact === true ? "h-6 px-2" : "h-(--row) px-3",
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
                    props.compact === true ? "h-6 px-2 text-[0.5625rem]" : "h-9 px-3",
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
        record={open}
        title={open === null ? "" : String(open.values[titleField] ?? props.view.title)}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}

function StatKind(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot; readonly compact?: boolean }) {
  const spec = props.view.stat;
  const format = useFormat();
  const dates = useDates();
  const { state } = useVault();
  const today = state.kind === "ready" ? state.today : "";
  const rows = useMemo(() => viewRows(props.view, props.snapshot), [props.view, props.snapshot]);
  if (spec === undefined) return null;
  const types = fieldTypes(props.view, props.snapshot);
  const tiles = statModel(spec, rows, today);
  const shown = props.compact === true ? tiles.slice(0, 2) : tiles;
  const periodLabel = (p: string | undefined) => (p === undefined ? "" : p.length === 7 ? dates.month(p, true) : p);
  return (
    <ul
      className={cn("grid gap-3", props.compact === true ? "grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4")}
      data-view-stat=""
    >
      {shown.map((t) => {
        const auto =
          t.tile.field === undefined
            ? { format: "integer" as const }
            : autoFormat(t.tile.field, types.get(t.tile.field));
        const fmt = t.tile.format ?? (t.tile.aggregate === "count" ? "integer" : auto.format);
        const currency = t.tile.currency ?? ("currency" in auto ? auto.currency : undefined) ?? "EUR";
        const value = format(t.value, fmt, currency);
        const change = typeof t.value === "number" && typeof t.previous === "number" ? t.value - t.previous : undefined;
        return (
          <li
            key={t.label}
            data-stat-tile=""
            className={cn(
              "flex flex-col gap-1 rounded-lg border border-border-faint bg-card",
              props.compact === true ? "p-2.5" : "p-4",
            )}
          >
            <p className="text-xs font-medium text-muted-foreground">{t.label}</p>
            <p
              className={cn(
                "tabular leading-tight font-semibold tracking-tight",
                props.compact === true ? "text-lg" : "text-2xl",
              )}
            >
              {value}
            </p>
            {props.compact !== true && (t.period !== undefined || change !== undefined) && (
              <p className="flex items-center gap-1 font-mono text-[0.6875rem] text-muted-foreground">
                {change !== undefined &&
                  (change === 0 ? (
                    <span>same as the previous {spec.period?.unit ?? "period"}</span>
                  ) : (
                    <>
                      {change > 0 ? (
                        <TrendingUp aria-hidden="true" size={13} />
                      ) : (
                        <TrendingDown aria-hidden="true" size={13} />
                      )}
                      <span>
                        {change > 0 ? "+" : "−"}
                        {format(Math.abs(change), fmt, currency)} vs previous
                      </span>
                    </>
                  ))}
                {change === undefined && t.period !== undefined && <span>{periodLabel(t.period)}</span>}
              </p>
            )}
          </li>
        );
      })}
    </ul>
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
        record={open}
        title={open === null ? "" : String(open.values[spec.title] ?? props.view.title)}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

/** A view's body, whatever its kind. */
export function ViewBody(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  const rows = useMemo(() => viewRows(props.view, props.snapshot), [props.view, props.snapshot]);
  if (rows.length === 0) return <Empty>The source has no rows yet.</Empty>;
  switch (props.view.kind) {
    case "chart":
      return <ChartArea view={props.view} rows={rows} />;
    case "table":
      return <TableKind view={props.view} snapshot={props.snapshot} />;
    case "stat":
      return <StatKind view={props.view} snapshot={props.snapshot} />;
    case "board":
      return <BoardKind view={props.view} snapshot={props.snapshot} />;
  }
}

/** One view in a card, with its title, source and an optional menu. Stat views are their tiles, without a card. */
export function ViewChart(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly heading?: boolean;
  readonly menu?: ReactNode;
}) {
  const references = useShowReferences();
  const count = useMemo(() => viewRows(props.view, props.snapshot).length, [props.view, props.snapshot]);
  const header = (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        {props.heading === true && <h3 className="font-semibold">{props.view.title}</h3>}
        <p className="text-xs text-muted-foreground">
          {count} {count === 1 ? "row" : "rows"} from {viewSource(props.view)}
          {references && <SourceRef path={props.view.path} className="ml-2" />}
        </p>
      </div>
      {props.menu}
    </div>
  );
  if (props.view.kind === "stat" || props.view.kind === "board") {
    return (
      <div data-view-kind={props.view.kind}>
        {header}
        <ViewBody view={props.view} snapshot={props.snapshot} />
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

/** A small, recognizable preview of a view for the Views grid. */
export function ViewThumb(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  const rows = useMemo(() => viewRows(props.view, props.snapshot), [props.view, props.snapshot]);
  if (rows.length === 0) return <p className="pt-8 text-center text-xs text-muted-foreground">No rows yet</p>;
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
