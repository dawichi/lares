/**
 * Knowledge: browse notes by folder, browse the record tables, or search both. It lists only what core's context
 * index allows (the same entries as `lares search`). Keys: ↓ from the search box to the results, ↑↓ between them,
 * Escape clears the search. Read only.
 */
import { contextEntries } from "@lares/core";
import BookOpen from "lucide-react/icons/book-open";
import SearchX from "lucide-react/icons/search-x";
import { type KeyboardEvent, type ReactNode, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Empty, PageHeader, Segmented, useShowReferences } from "../components/common.tsx";
import { PromptButton } from "../components/PromptDialog.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Input, NativeSelect } from "../components/ui/input.tsx";
import {
  browseNotes,
  folderOf,
  folderOptions,
  type Hit,
  inFolder,
  type KindFilter,
  ofKind,
  searchHits,
} from "../lib/knowledge-model.ts";
import { humanize } from "../lib/vault-links.ts";
import { tables } from "../lib/vault-model.ts";
import { href } from "../router.ts";
import type { VaultState } from "../vault.tsx";

const PAGE = 30;
const SEARCH_ID = "knowledge-search";
const RESULT = "block px-5 py-4 hover:bg-accent focus-visible:bg-accent";

/** The last search and filters, kept in memory only, so going back from a note returns to the same list. */
let remembered: { query: string; kind: KindFilter; folder: string } = { query: "", kind: "all", folder: "" };

function folderLabel(folder: string): string {
  return folder === "" ? "Top of the vault" : folder.split("/").join(" / ");
}

/** Arrow keys move between results; up from the first one returns to the search box. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (step === 0 || event.metaKey || event.ctrlKey || event.altKey) return;
  const results = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-result]")];
  const index = results.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  if (index + step < 0) document.getElementById(SEARCH_ID)?.focus();
  else results[index + step]?.focus();
}

export function Knowledge({ state }: { readonly state: Extract<VaultState, { kind: "ready" }> }) {
  const { snapshot, files } = state;
  const references = useShowReferences();
  const [query, setQuery] = useState(remembered.query);
  const [kind, setKind] = useState<KindFilter>(remembered.kind);
  const [chosen, setFolder] = useState(remembered.folder);
  const [limit, setLimit] = useState(PAGE);
  const text = useDeferredValue(query.trim());

  const entries = useMemo(() => contextEntries(snapshot, files), [snapshot, files]);
  const ofThisKind = useMemo(() => ofKind(entries, kind), [entries, kind]);
  const folders = useMemo(() => folderOptions(ofThisKind), [ofThisKind]);
  // A folder that no longer holds anything of this kind stops filtering.
  const folder = folders.some((f) => f.folder === chosen) ? chosen : "";
  const scoped = useMemo(() => ofThisKind.filter((e) => inFolder(e.path, folder)), [ofThisKind, folder]);
  const listTables = text === "" && kind === "records";
  const hits = useMemo(() => (text === "" ? browseNotes(scoped) : searchHits(scoped, text)), [scoped, text]);
  const recordTables = useMemo(() => {
    const paths = new Set<string>(scoped.filter((e) => e.kind !== "note").map((e) => e.path));
    return tables(snapshot).filter((t) => paths.has(t.path));
  }, [snapshot, scoped]);

  useEffect(() => {
    // A remembered search is selected, so typing starts a new one.
    const input = document.querySelector<HTMLInputElement>(`#${SEARCH_ID}`);
    input?.focus();
    input?.select();
  }, []);
  useEffect(() => {
    remembered = { query, kind, folder: chosen };
  }, [query, kind, chosen]);

  const change = (next: () => void) => {
    next();
    setLimit(PAGE);
  };
  const clear = () =>
    change(() => {
      setQuery("");
      setFolder("");
      setKind("all");
      document.getElementById(SEARCH_ID)?.focus();
    });

  const schema = (path: string) => snapshot.registries.find((r) => r.path === path)?.schema;
  const datasets = [...snapshot.datasets.values()];
  /** Where a hit opens, and what to call it: a record is named by its title column when it has one. */
  const describe = (hit: Hit): { to: string; title: string; context: string } => {
    if (hit.kind === "note") {
      return { to: href({ view: "note", path: hit.path }), title: hit.title, context: folderLabel(folderOf(hit.path)) };
    }
    if (hit.kind === "registry") {
      const name = schema(hit.path) ?? "";
      return {
        to: href({
          view: "data",
          kind: "registry",
          name,
          line: hit.line,
          tablePath: snapshot.registries.filter((r) => r.schema === name).length > 1 ? hit.path : undefined,
        }),
        title: hit.title,
        context: `${humanize(name)} record`,
      };
    }
    const dataset = datasets.find((d) => d.path === hit.path);
    const values = dataset?.rows?.find((r) => r.line === hit.line)?.values;
    const name = dataset?.name ?? hit.title;
    const label = humanize(name.replaceAll(".", " "));
    // A row the schema rejects is not in the table: it is explained in Data issues.
    if (values === undefined) {
      return { to: href({ view: "issues" }), title: label, context: `${label} row with a data issue` };
    }
    return {
      to: href({ view: "data", kind: "dataset", name, line: hit.line }),
      title: values.get("title")?.key ?? values.get("name")?.key ?? label,
      context: `${label} row`,
    };
  };

  const shown = hits.slice(0, limit);
  const total = listTables ? recordTables.length : hits.length;
  const noun = text !== "" ? "match" : listTables ? "table" : "note";
  const count = `${total.toLocaleString("en")} ${total === 1 ? noun : noun === "match" ? "matches" : `${noun}s`}`;

  const row = (hit: Hit): ReactNode => {
    const { to, title, context } = describe(hit);
    return (
      <li key={hit.key}>
        <a data-result="" href={to} className={RESULT}>
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 text-sm font-semibold break-words">{title}</span>
            {text !== "" && <span className="text-xs text-muted-foreground">{context}</span>}
          </span>
          {hit.excerpt !== "" && (
            <span className="mt-1 line-clamp-2 text-sm break-words text-muted-foreground">{hit.excerpt}</span>
          )}
          {references && (
            <span className="mt-2 block font-mono text-xs break-all text-muted-foreground">
              {hit.path}:{hit.line}
            </span>
          )}
        </a>
      </li>
    );
  };

  // Browsing groups the notes by folder; a search keeps core's best-match order.
  const groups = new Map<string, Hit[]>();
  if (text === "") {
    for (const hit of shown) {
      const key = folderOf(hit.path);
      groups.set(key, [...(groups.get(key) ?? []), hit]);
    }
  }

  return (
    <>
      <PageHeader
        title="Knowledge"
        description="Browse notes, or search notes, decisions, tasks and data."
        actions={<PromptButton label="Capture a thought" target={{ kind: "capture" }} />}
      />
      <search className="mb-3 flex flex-col gap-3">
        <Input
          className="h-11"
          id={SEARCH_ID}
          type="search"
          aria-label="Search knowledge"
          placeholder="Find a person, topic or ID…"
          value={query}
          onChange={(e) => change(() => setQuery(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query !== "") {
              e.preventDefault();
              change(() => setQuery(""));
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              document.querySelector<HTMLElement>("[data-result]")?.focus();
            }
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<KindFilter>
            label="Show"
            value={kind}
            onChange={(next) => change(() => setKind(next))}
            options={[
              { value: "all", label: "All" },
              { value: "notes", label: "Notes" },
              { value: "records", label: "Records" },
            ]}
          />
          <NativeSelect
            className="max-w-full min-w-48"
            aria-label="Folder"
            value={folder}
            onChange={(e) => change(() => setFolder(e.target.value))}
          >
            <option value="">All folders</option>
            {folders.map((f) => (
              <option key={f.folder} value={f.folder}>
                {folderLabel(f.folder)}
              </option>
            ))}
          </NativeSelect>
          {(query !== "" || kind !== "all" || folder !== "") && (
            <Button variant="ghost" size="sm" onClick={clear}>
              Clear filters
            </Button>
          )}
        </div>
      </search>
      <p role="status" className="mb-3 text-xs text-muted-foreground">
        {count}
        {!listTables && hits.length > shown.length && `, showing ${shown.length}`} · Raw sources and private notes are
        left out.
      </p>
      {total === 0 ? (
        text !== "" || folder !== "" ? (
          <Empty icon={<SearchX />} title="Nothing found">
            <p>Try fewer words, another folder, or show all kinds.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={clear}>
              Clear filters
            </Button>
          </Empty>
        ) : (
          <Empty icon={<BookOpen />} title={listTables ? "No records yet" : "No notes yet"}>
            <p>
              {listTables
                ? "Ask your agent to start a list: tasks, decisions or a table of data. It will appear here."
                : "Capture a thought and ask your agent to file it. Notes it keeps will appear here."}
            </p>
          </Empty>
        )
      ) : listTables ? (
        <Card className="overflow-hidden">
          <ul className="divide-y" onKeyDown={moveFocus}>
            {recordTables.map((t) => (
              <li key={t.path}>
                <a
                  data-result=""
                  className={`flex items-center justify-between gap-3 ${RESULT}`}
                  href={href({
                    view: "data",
                    kind: t.kind,
                    name: t.name,
                    tablePath:
                      t.kind === "registry" && snapshot.registries.filter((r) => r.schema === t.name).length > 1
                        ? t.path
                        : undefined,
                  })}
                >
                  <span className="min-w-0 text-sm font-semibold break-words">
                    {humanize(t.name.replaceAll(".", " "))}
                  </span>
                  <Badge>
                    {t.rows.length.toLocaleString("en")} {t.rows.length === 1 ? "row" : "rows"}
                  </Badge>
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : text !== "" ? (
        <Card className="overflow-hidden">
          <ul className="divide-y" onKeyDown={moveFocus}>
            {shown.map(row)}
          </ul>
        </Card>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys only move between the links inside
        <div className="flex flex-col gap-5" onKeyDown={moveFocus}>
          {[...groups].map(([group, list]) => (
            <section key={group} aria-label={folderLabel(group)}>
              <h2 className="mb-2 text-xs font-semibold text-muted-foreground">{folderLabel(group)}</h2>
              <Card className="overflow-hidden">
                <ul className="divide-y">{list.map(row)}</ul>
              </Card>
            </section>
          ))}
        </div>
      )}
      {!listTables && hits.length > shown.length && (
        <Button variant="outline" className="mt-4" onClick={() => setLimit((n) => n + PAGE)}>
          Show {Math.min(PAGE, hits.length - shown.length)} more
        </Button>
      )}
    </>
  );
}
