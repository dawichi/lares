/**
 * The agenda item sheet (spec/ui.md, Agenda): everything the vault holds about one item, opened from the list,
 * the board or a calendar day. Its fields come from the record core read (registry row, dataset row or note), its
 * history from the Changes view's allow-listed Git reads, and its actions are prompts for the user's agent. The
 * dashboard still writes nothing.
 */
import { type AgendaItem, type ItemAction, itemReference, type VaultPath, type VaultSnapshot } from "@lares/core";
import CalendarClock from "lucide-react/icons/calendar-clock";
import CircleCheck from "lucide-react/icons/circle-check";
import Copy from "lucide-react/icons/copy";
import Database from "lucide-react/icons/database";
import MessageCircleQuestion from "lucide-react/icons/message-circle-question";
import XIcon from "lucide-react/icons/x";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { PromptDialog } from "../components/PromptDialog.tsx";
import { statusChip } from "../components/StatusChip.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../components/ui/sheet.tsx";
import { useCopy } from "../components/ui/toast.tsx";
import { relative } from "../dates.ts";
import { sourceLabel } from "../lib/agenda-model.ts";
import { type FileHistory, fileHistory, useHistoryGeneration } from "../lib/history.ts";
import { pathLinks } from "../lib/path-links.ts";
import { rawDataHref } from "../lib/raw-data-route.ts";
import { humanize, withoutLeadingTitle } from "../lib/vault-links.ts";
import { linkTargets } from "../lib/vault-model.ts";
import { InlineText, type LinkResolver, Markdown } from "../markdown.tsx";
import { href } from "../router.ts";
import { useDates } from "../settings.tsx";
import { useVault } from "../vault.tsx";

const NO_DOCUMENTS: ReadonlySet<string> = new Set();

/** The record behind an item, as field → text, plus a note body when the item comes from a note. */
export function itemRecord(
  item: AgendaItem,
  snapshot: VaultSnapshot,
  files: ReadonlyMap<VaultPath, string>,
): { fields: [string, string][]; body?: string } {
  if (item.source.kind === "registry") {
    const registry = snapshot.registries.find((r) => r.path === item.path);
    const row = registry?.rows.find((r) => r.line === item.line);
    if (registry === undefined || row === undefined) return { fields: [] };
    return { fields: registry.headers.map((h) => [h, row.cells[h] ?? ""] as [string, string]) };
  }
  if (item.source.kind === "dataset") {
    const dataset = [...snapshot.datasets.values()].find((d) => d.path === item.path);
    const row = dataset?.rows?.find((r) => r.line === item.line);
    if (dataset === undefined || row === undefined) return { fields: [] };
    return {
      fields: dataset.resource.schema.fields.map((f) => [f.name, String(row.values.get(f.name)?.key ?? "")]),
    };
  }
  const note = snapshot.notes.find((n) => n.path === item.path);
  if (note === undefined) return { fields: [] };
  const text = (files.get(note.path) ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .slice(note.bodyStartLine - 1);
  return {
    fields: Object.entries(note.frontmatter).map(([k, v]) => [
      k,
      typeof v === "string" ? v : Array.isArray(v) ? v.join(", ") : JSON.stringify(v),
    ]),
    body: withoutLeadingTitle(text.join("\n")).trim(),
  };
}

function Field(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 break-words">{props.children}</dd>
    </div>
  );
}

/**
 * The text of one field of the record behind an item. A Markdown registry's text is Markdown (bold, code, strike and
 * links that resolve from the registry's own file); a dataset's value and a note's field are data, shown as they are.
 */
export function FieldText(props: {
  readonly kind: AgendaItem["source"]["kind"];
  readonly value: string;
  readonly links?: LinkResolver | undefined;
}) {
  if (props.kind !== "registry") return <>{props.value}</>;
  return <InlineText text={props.value} {...(props.links !== undefined ? { links: props.links } : {})} />;
}

export function History(props: { readonly path: string }) {
  const dates = useDates();
  const [history, setHistory] = useState<FileHistory | "loading" | { error: string }>("loading");
  // Refresh reads it again; the list stays on screen meanwhile, and a read that was overtaken is ignored.
  const refreshed = useHistoryGeneration();
  const shown = useRef(props.path);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a Refresh is the reason to read again, though the read doesn't use its number
  useEffect(() => {
    let current = true;
    if (shown.current !== props.path) setHistory("loading");
    shown.current = props.path;
    fileHistory(props.path)
      .then((value) => {
        if (current) setHistory(value);
      })
      .catch((e: unknown) => {
        if (current) setHistory({ error: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      current = false;
    };
  }, [props.path, refreshed]);
  if (history === "loading")
    return (
      <p aria-busy="true" className="text-[0.8125rem] text-muted-foreground">
        Loading history…
      </p>
    );
  if ("error" in history)
    return <p className="text-[0.8125rem] text-destructive">The history couldn't be read: {history.error}</p>;
  if (!history.repository)
    return <p className="text-[0.8125rem] text-muted-foreground">This brain has no Git history of its own.</p>;
  if (history.commits.length === 0)
    return (
      <p className="text-[0.8125rem] text-muted-foreground">
        No change to this file in the latest {history.scanned} commits.
      </p>
    );
  return (
    <ol className="flex flex-col">
      {history.commits.map((c) => (
        <li key={c.oid} className="flex items-baseline gap-3 border-b border-border-faint py-2 last:border-b-0">
          <span className="tabular w-24 shrink-0 font-mono text-xs text-muted-foreground">
            {dates.date(c.date.slice(0, 10), { weekday: false })}
          </span>
          <a
            href={href({ view: "changes", commit: c.oid })}
            className="min-w-0 flex-1 truncate text-[0.8125rem] hover:text-primary hover:underline"
          >
            {c.subject}
          </a>
          {c.agent !== null && <Badge tone="primary">{c.agent}</Badge>}
        </li>
      ))}
    </ol>
  );
}

export function ItemSheet(props: {
  readonly item: AgendaItem | null;
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly today: string;
  readonly onClose: () => void;
}) {
  const { item } = props;
  const dates = useDates();
  const copy = useCopy();
  const [action, setAction] = useState<ItemAction | null>(null);
  const record = item === null ? { fields: [] } : itemRecord(item, props.snapshot, props.files);
  const { state } = useVault();
  const documents = state.kind === "ready" ? state.documents : NO_DOCUMENTS;
  const targets = useMemo(() => linkTargets(props.snapshot), [props.snapshot]);
  // Links in the note, and in a registry row's text, are relative to the file they are in, never to another page.
  const links = useMemo<LinkResolver | undefined>(
    () => (item === null ? undefined : pathLinks(item.path, targets, documents)),
    [item, targets, documents],
  );
  const { onClose } = props;
  // A row number may identify a different item after an external edit.
  const source = useRef<string | undefined>(undefined);
  useEffect(() => {
    const next = item ? props.files.get(item.path) : undefined;
    if (item && source.current !== undefined && source.current !== next) onClose();
    source.current = next;
    if (!item) setAction(null);
  }, [item, props.files, onClose]);
  // A link to another vault page navigates; the sheet closes so the page underneath is the one shown.
  useEffect(() => {
    if (item === null) return;
    window.addEventListener("hashchange", onClose);
    return () => window.removeEventListener("hashchange", onClose);
  }, [item, onClose]);
  const shown = new Set(["title", "status", "area", item?.source.field ?? "", "time", "repeat", "recurrence"]);
  const rawData = item === null ? null : rawDataHref(item, props.snapshot);
  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent
        side="right"
        data-item-sheet=""
        className="w-full max-w-md overflow-y-auto border-l bg-card text-card-foreground"
      >
        {item !== null && (
          <div className="flex flex-col gap-6 p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-2">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="outline">{sourceLabel(item)}</Badge>
                  {statusChip(item)}
                </span>
                <SheetTitle className="text-xl leading-snug font-semibold">{item.title}</SheetTitle>
                <SheetDescription className="font-mono text-[0.8125rem] text-muted-foreground">
                  {dates.date(item.date)} · {relative(props.today, item.date)}
                </SheetDescription>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={props.onClose}>
                <XIcon aria-hidden="true" size={16} />
              </Button>
            </div>

            <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm" data-item-details="">
              <Field label={humanize(item.source.field)}>
                <span className="tabular">{dates.date(item.date)}</span>
                {item.time !== undefined && <span className="tabular"> · {item.time}</span>}
              </Field>
              {item.recurrence !== undefined && <Field label="Repeats">{item.recurrence}</Field>}
              {item.status !== undefined && (
                <Field label="Status">
                  {statusChip(item)}
                  {item.statuses !== undefined && (
                    <span className="text-muted-foreground"> · of {item.statuses.join(", ")}</span>
                  )}
                </Field>
              )}
              {item.area !== undefined && (
                <Field label="Area">
                  <a
                    className="font-medium text-primary hover:underline"
                    href={href({ view: "areas", area: item.area })}
                  >
                    {item.area}
                  </a>
                </Field>
              )}
              <Field label="Reference">
                <span className="font-mono text-[0.8125rem]">{itemReference(item)}</span>
              </Field>
            </dl>

            <section aria-labelledby="item-actions" className="flex flex-col gap-2">
              <h3
                id="item-actions"
                className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase"
              >
                Ask your agent
              </h3>
              <div className="flex flex-wrap gap-2" data-item-actions="">
                <Button variant="outline" size="sm" onClick={() => setAction("outcome")}>
                  Record outcome
                </Button>
                {item.status !== undefined && item.open && (
                  <Button variant="outline" size="sm" onClick={() => setAction("done")}>
                    <CircleCheck aria-hidden="true" size={15} />
                    Mark as done
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setAction("postpone")}>
                  <CalendarClock aria-hidden="true" size={15} />
                  Postpone
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAction("explain")}>
                  <MessageCircleQuestion aria-hidden="true" size={15} />
                  Tell me more
                </Button>
                <Button variant="ghost" size="sm" onClick={() => copy(itemReference(item), "Reference")}>
                  <Copy aria-hidden="true" size={15} />
                  Copy reference
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Each makes a prompt citing {itemReference(item)}. The dashboard changes nothing.
              </p>
            </section>

            {record.fields.length > 0 && (
              <section aria-labelledby="item-record" className="flex flex-col gap-2">
                <h3
                  id="item-record"
                  className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase"
                >
                  In your brain
                </h3>
                <dl
                  className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg border border-border-faint bg-muted/60 p-3 text-[0.8125rem]"
                  data-item-fields=""
                >
                  {record.fields
                    .filter(([k, v]) => v !== "" && !shown.has(k))
                    .map(([k, v]) => (
                      <Field key={k} label={humanize(k)}>
                        <span className="whitespace-pre-wrap">
                          <FieldText kind={item.source.kind} value={v} links={links} />
                        </span>
                      </Field>
                    ))}
                  {record.fields.every(([k, v]) => v === "" || shown.has(k)) && (
                    <p className="col-span-2 text-muted-foreground">No other fields.</p>
                  )}
                </dl>
                {item !== null && rawData !== null && (
                  <a
                    href={rawData}
                    className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-primary hover:underline"
                  >
                    <Database aria-hidden="true" size={13} />
                    Open {item.source.name} in Raw data
                  </a>
                )}
              </section>
            )}

            {record.body !== undefined && record.body !== "" && (
              <section aria-labelledby="item-note" className="flex flex-col gap-2">
                <h3
                  id="item-note"
                  className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase"
                >
                  Note
                </h3>
                <Markdown text={record.body} {...(links !== undefined ? { links } : {})} />
              </section>
            )}

            <section aria-labelledby="item-history" className="flex flex-col gap-1" data-item-history="">
              <h3
                id="item-history"
                className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase"
              >
                Recent changes to {item.path}
              </h3>
              <History path={item.path} />
            </section>
            <PromptDialog
              target={{ kind: "agenda-item", action: action ?? "explain", item }}
              open={action !== null}
              onOpenChange={(open) => !open && setAction(null)}
            />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
