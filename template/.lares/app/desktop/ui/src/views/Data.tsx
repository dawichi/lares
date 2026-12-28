/**
 * Raw data (spec/ui.md, Views 3): the vault's registries and datasets, and a table for each with search, value
 * filters, sorting by any column (newest first where there is a date) and paging, so every row is reachable.
 */
import type { VaultSnapshot } from "@lares/core";
import ArrowDown from "lucide-react/icons/arrow-down";
import ArrowUp from "lucide-react/icons/arrow-up";
import ArrowUpDown from "lucide-react/icons/arrow-up-down";
import ChevronLeft from "lucide-react/icons/chevron-left";
import ChevronRight from "lucide-react/icons/chevron-right";
import Database from "lucide-react/icons/database";
import Search from "lucide-react/icons/search";
import { useState } from "react";
import { Empty, PageHeader, SourceRef, Toolbar, useShowReferences } from "../components/common.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Input, NativeSelect } from "../components/ui/input.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table.tsx";
import { findTable } from "../lib/raw-data-route.ts";
import { defaultSort, filterableColumns, queryTable, type Sort } from "../lib/table-query.ts";
import { cn } from "../lib/utils.ts";
import { tables, type Table as VaultTable } from "../lib/vault-model.ts";
import { href } from "../router.ts";
import { useDates } from "../settings.tsx";

const SIZES = ["25", "50", "100"] as const;

/**
 * What a table's rows leave out or can't vouch for, with a link to Data issues: a file that can't be read as its
 * schema says, and the rows doctor rejects (counted once each). A registry shows those rows; a dataset doesn't.
 */
function TableHealth(props: { readonly table: VaultTable }) {
  const { table } = props;
  const parts: string[] = [];
  if (table.unreadable) {
    parts.push(
      table.kind === "dataset" ? "Can't be read as its schema says" : "Doesn't match its schema, rows not checked",
    );
  }
  if (table.invalid > 0) {
    const rows = `${table.invalid.toLocaleString("en")} invalid ${table.invalid === 1 ? "row" : "rows"}`;
    parts.push(table.invalidShown ? `${rows}, shown here` : `${rows} not shown`);
  }
  if (parts.length === 0) return null;
  return (
    <a className="font-medium text-destructive hover:underline" href={href({ view: "issues" })} data-table-health="">
      {parts.join(" · ")} · see Data issues
    </a>
  );
}

export function TableView(props: { readonly table: VaultTable; readonly embedded?: boolean }) {
  const { table } = props;
  const dates = useDates();
  const references = useShowReferences();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<ReadonlyMap<number, string>>(new Map());
  const [sort, setSort] = useState<Sort | null>(() => defaultSort(table));
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<(typeof SIZES)[number]>("50");
  const filterable = filterableColumns(table);
  const result = queryTable(table, { search, filters, sort, page, size: Number(size) });
  const first = result.matching === 0 ? 0 : (result.page - 1) * Number(size) + 1;
  const last = first === 0 ? 0 : first + result.rows.length - 1;

  const toggleSort = (column: number) => {
    setSort((current) =>
      current?.column !== column
        ? { column, direction: table.columns[column]?.type === "text" ? "asc" : "desc" }
        : { column, direction: current.direction === "asc" ? "desc" : "asc" },
    );
    setPage(1);
  };

  return (
    <>
      {props.embedded !== true && (
        <PageHeader
          back={{ href: href({ view: "data" }), label: "Back to Raw data" }}
          title={table.name}
          description={
            <>
              {table.kind === "registry" ? "Registry" : "Dataset"} · {table.rows.length.toLocaleString("en")} rows
              {(table.unreadable || table.invalid > 0) && (
                <>
                  {" · "}
                  <TableHealth table={table} />
                </>
              )}
            </>
          }
          {...(references ? { meta: <SourceRef path={table.path} className="mt-1 block" /> } : {})}
        />
      )}
      {props.embedded === true && (table.unreadable || table.invalid > 0) && (
        <p className="mb-3 text-sm">
          <TableHealth table={table} />
        </p>
      )}
      <Toolbar>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search all columns</span>
            <Search
              aria-hidden="true"
              size={15}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={search}
              placeholder="Search"
              className="w-56 pl-8"
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          {filterable.map(({ index, values }) => {
            const name = table.columns[index]?.name ?? "";
            return (
              <label key={index}>
                <span className="sr-only">Filter by {name}</span>
                <NativeSelect
                  value={filters.get(index) ?? ""}
                  data-column-filter={name}
                  onChange={(e) => {
                    const next = new Map(filters);
                    if (e.target.value === "") next.delete(index);
                    else next.set(index, e.target.value);
                    setFilters(next);
                    setPage(1);
                  }}
                >
                  <option value="">Any {name}</option>
                  {values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            );
          })}
        </div>
        <p className="tabular text-xs text-muted-foreground" aria-live="polite" data-table-count="">
          {result.matching === table.rows.length
            ? `${table.rows.length.toLocaleString("en")} rows`
            : `${result.matching.toLocaleString("en")} of ${table.rows.length.toLocaleString("en")} rows match`}
        </p>
      </Toolbar>
      {result.matching === 0 ? (
        table.rows.length === 0 && table.unreadable ? (
          <Empty icon={<Database />} title="This table can't be read">
            Its file doesn't match its schema, so no row can be shown.{" "}
            <a className="font-medium text-primary hover:underline" href={href({ view: "issues" })}>
              Data issues
            </a>{" "}
            says what to fix.
          </Empty>
        ) : (
          <Empty icon={<Database />}>
            {table.rows.length === 0
              ? table.invalid > 0
                ? "No valid rows: every row has a problem listed in Data issues."
                : "No rows yet."
              : "No row matches the search or filters."}
          </Empty>
        )
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                {references && (
                  <TableHead scope="col" className="w-14">
                    line
                  </TableHead>
                )}
                {table.columns.map((c, i) => {
                  const sorted = sort?.column === i ? sort.direction : null;
                  const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                  return (
                    <TableHead
                      key={c.name}
                      scope="col"
                      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
                      className={cn(c.type === "number" && "text-right")}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(i)}
                        className={cn(
                          "transition-quick -mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground",
                          sorted !== null && "text-foreground",
                        )}
                      >
                        {c.name}
                        <Icon aria-hidden="true" size={12} className={sorted === null ? "opacity-40" : ""} />
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((row) => (
                <TableRow key={row.line}>
                  {references && (
                    <TableCell className="tabular font-mono text-xs text-muted-foreground">{row.line}</TableCell>
                  )}
                  {row.cells.map((cell, i) => {
                    const type = table.columns[i]?.type;
                    return (
                      <TableCell
                        // biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed per table
                        key={i}
                        className={cn(
                          "max-w-[28rem] truncate",
                          type === "number" && "tabular text-right",
                          type === "date" && "tabular",
                        )}
                        title={cell.length > 40 ? cell : undefined}
                      >
                        {type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(cell)
                          ? dates.date(cell, { weekday: false })
                          : cell}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5" data-pager="">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Rows per page
              <NativeSelect
                value={size}
                onChange={(e) => {
                  setSize(e.target.value as (typeof SIZES)[number]);
                  setPage(1);
                }}
              >
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <div className="flex items-center gap-2">
              <span className="tabular text-xs text-muted-foreground">
                {first.toLocaleString("en")}–{last.toLocaleString("en")} of {result.matching.toLocaleString("en")}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Previous page"
                disabled={result.page <= 1}
                onClick={() => setPage(result.page - 1)}
              >
                <ChevronLeft aria-hidden="true" size={16} />
              </Button>
              <span className="tabular text-xs">
                Page {result.page} of {result.pages}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Next page"
                data-next-page=""
                disabled={result.page >= result.pages}
                onClick={() => setPage(result.page + 1)}
              >
                <ChevronRight aria-hidden="true" size={16} />
              </Button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}

export function DataPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly line?: number | undefined;
  readonly tablePath?: string | undefined;
  readonly kind?: "registry" | "dataset" | undefined;
  readonly name?: string | undefined;
}) {
  const references = useShowReferences();
  const all = tables(props.snapshot);
  if (props.kind !== undefined && props.name !== undefined) {
    const table = findTable(all, props.kind, props.name, props.tablePath);
    return table === undefined ? (
      <>
        <PageHeader back={{ href: href({ view: "data" }), label: "Back to Raw data" }} title={props.name} />
        <Empty icon={<Database />}>No {props.kind} with that name in this brain.</Empty>
      </>
    ) : props.line !== undefined ? (
      <>
        <a
          className="mb-3 block text-sm text-primary hover:underline"
          href={href({ view: "data", kind: table.kind, name: table.name, tablePath: props.tablePath })}
        >
          Show all rows · viewing line {props.line}
        </a>
        <TableView
          key={`${table.kind}/${table.path}/${props.line}`}
          table={{ ...table, rows: table.rows.filter((r) => r.line === props.line) }}
        />
      </>
    ) : (
      <TableView key={`${table.kind}/${table.path}`} table={table} />
    );
  }
  return (
    <>
      <PageHeader title="Raw data" description="Every registry and dataset in your brain, as tables." />
      {all.length === 0 ? (
        <Empty icon={<Database />} title="No registries or datasets yet">
          Registries are Markdown tables like <code className="font-mono">loops.md</code>; datasets are CSV files with a
          schema.
        </Empty>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col">Name</TableHead>
                <TableHead scope="col">Kind</TableHead>
                <TableHead scope="col" className="text-right">
                  Rows
                </TableHead>
                {references && <TableHead scope="col">File</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {all.map((t) => (
                <TableRow key={t.path}>
                  <TableCell>
                    <a
                      className="font-medium text-foreground hover:text-primary hover:underline"
                      href={href({
                        view: "data",
                        kind: t.kind,
                        name: t.name,
                        tablePath:
                          t.kind === "registry" &&
                          props.snapshot.registries.filter((r) => r.schema === t.name).length > 1
                            ? t.path
                            : undefined,
                      })}
                    >
                      {t.name}
                    </a>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5">
                      <Badge tone="outline" className="font-normal">
                        {t.kind}
                      </Badge>
                      {t.unreadable && <Badge tone="danger">can't be read</Badge>}
                      {t.invalid > 0 && <Badge tone="danger">{t.invalid.toLocaleString("en")} invalid</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="tabular text-right">{t.rows.length.toLocaleString("en")}</TableCell>
                  {references && (
                    <TableCell>
                      <SourceRef path={t.path} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}
