/** Data (spec/ui.md, Views 3): registries and datasets, and a filterable table for each. */
import type { VaultSnapshot } from "@lares/core";
import { useState } from "react";
import { Badge, Empty, PageHeader, Panel, SourceRef } from "../components/ui.tsx";
import { href } from "../router.ts";

const LIMIT = 500;

interface Table {
  readonly kind: "registry" | "dataset";
  readonly name: string;
  readonly path: string;
  readonly columns: readonly { name: string; numeric: boolean }[];
  readonly rows: readonly { line: number; cells: readonly string[] }[];
  /** Rows doctor rejected (shown in Data issues, not here). */
  readonly skipped: number;
}

export function tables(snapshot: VaultSnapshot): Table[] {
  const list: Table[] = [];
  for (const registry of snapshot.registries) {
    list.push({
      kind: "registry",
      name: registry.schema,
      path: registry.path,
      columns: registry.headers.map((name) => ({ name, numeric: false })),
      rows: registry.rows.map((row) => ({ line: row.line, cells: registry.headers.map((h) => row.cells[h] ?? "") })),
      skipped: snapshot.issues.filter((i) => i.code === "registry.row-invalid" && i.path === registry.path).length,
    });
  }
  for (const dataset of snapshot.datasets.values()) {
    const fields = dataset.resource.schema.fields;
    list.push({
      kind: "dataset",
      name: dataset.name,
      path: dataset.path,
      columns: fields.map((f) => ({ name: f.name, numeric: f.type === "integer" || f.type === "number" })),
      rows: (dataset.rows ?? []).map((row) => ({
        line: row.line,
        cells: fields.map((f) => row.values.get(f.name)?.key ?? ""),
      })),
      skipped: dataset.invalidRows.length,
    });
  }
  return list.sort((a, b) => (a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind === "registry" ? -1 : 1));
}

function TableView(props: { readonly table: Table }) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const matching =
    needle === ""
      ? props.table.rows
      : props.table.rows.filter((r) => r.cells.some((c) => c.toLowerCase().includes(needle)));
  const shown = matching.slice(0, LIMIT);
  return (
    <>
      <PageHeader
        title={props.table.name}
        context={<SourceRef path={props.table.path} />}
        controls={
          <label className="flex items-center gap-2 text-xs text-muted">
            Filter
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="rounded-control border border-line bg-surface px-2 py-1 text-sm text-ink"
            />
          </label>
        }
      />
      <p className="mb-3 text-xs text-muted">
        {matching.length === props.table.rows.length
          ? `${props.table.rows.length} rows`
          : `${matching.length} of ${props.table.rows.length} rows match`}
        {matching.length > LIMIT ? ` · showing the first ${LIMIT}` : ""}
        {props.table.skipped > 0 && (
          <>
            {" · "}
            <a className="text-danger underline" href={href({ view: "issues" })}>
              {props.table.skipped} invalid {props.table.skipped === 1 ? "row" : "rows"} not shown
            </a>
          </>
        )}
      </p>
      {shown.length === 0 ? (
        <Empty>{props.table.rows.length === 0 ? "No rows yet." : "No row matches the filter."}</Empty>
      ) : (
        <Panel className="overflow-x-auto">
          <table className="w-full border-collapse text-left whitespace-nowrap">
            <thead className="sticky top-0 bg-surface">
              <tr>
                <th scope="col" className="border-b border-line px-3 py-2 text-xs font-semibold text-muted">
                  line
                </th>
                {props.table.columns.map((c) => (
                  <th
                    key={c.name}
                    scope="col"
                    className={`border-b border-line px-3 py-2 text-xs font-semibold text-muted ${c.numeric ? "text-right" : ""}`}
                  >
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.line} className="border-b border-line last:border-b-0">
                  <td className="tabular px-3 py-1.5 font-mono text-xs text-muted">{row.line}</td>
                  {row.cells.map((cell, i) => (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed per table
                      key={i}
                      className={`px-3 py-1.5 ${props.table.columns[i]?.numeric === true ? "tabular text-right font-mono" : ""}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}

export function DataPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly kind?: "registry" | "dataset" | undefined;
  readonly name?: string | undefined;
}) {
  const all = tables(props.snapshot);
  if (props.kind !== undefined && props.name !== undefined) {
    const table = all.find((t) => t.kind === props.kind && t.name === props.name);
    return table === undefined ? (
      <>
        <PageHeader title={props.name} />
        <Empty>No {props.kind} with that name in this vault.</Empty>
      </>
    ) : (
      <TableView key={`${table.kind}/${table.name}`} table={table} />
    );
  }
  return (
    <>
      <PageHeader title="Data" context="Registries and datasets in this vault" />
      {all.length === 0 ? (
        <Empty>No registries or datasets yet.</Empty>
      ) : (
        <Panel>
          <ul>
            {all.map((t) => (
              <li
                key={`${t.kind}/${t.name}`}
                className="flex h-9 items-center gap-3 border-b border-line px-3 last:border-b-0"
              >
                <a
                  className="min-w-0 flex-1 truncate text-accent hover:underline"
                  href={href({ view: "data", kind: t.kind, name: t.name })}
                >
                  {t.name}
                </a>
                <Badge>{t.kind}</Badge>
                <span className="tabular w-20 text-right text-xs text-muted">{t.rows.length} rows</span>
                {t.skipped > 0 && <Badge tone="danger">{t.skipped} invalid</Badge>}
                <span className="hidden w-56 text-right md:block">
                  <SourceRef path={t.path} />
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
