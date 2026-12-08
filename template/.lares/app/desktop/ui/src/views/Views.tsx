/** Views (LARES-042): declarative Vega-Lite charts from `.lares/views/`. Vega loads only when a chart opens. */
import { type VaultSnapshot, type ViewRecord, viewRows } from "@lares/core";
import { lazy, Suspense, useMemo } from "react";
import { CustomizeButton } from "../components/Customize.tsx";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { Empty, PageHeader, Panel, SourceRef } from "../components/ui.tsx";
import { href } from "../router.ts";

const Chart = lazy(() => import("../chart.tsx"));

const sourceLabel = (view: ViewRecord) => ("dataset" in view.source ? view.source.dataset : view.source.registry);

/** One view's chart in a panel, with its title and source. */
export function ViewChart(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly heading?: boolean;
}) {
  const rows = useMemo(() => viewRows(props.view, props.snapshot), [props.view, props.snapshot]);
  return (
    <Panel className="p-4">
      {props.heading === true && <h2 className="mb-1 text-base font-semibold">{props.view.title}</h2>}
      <p className="mb-3 flex flex-wrap gap-x-3 text-xs text-muted">
        <span>
          {rows.length} rows from {sourceLabel(props.view)}
        </span>
        <SourceRef path={props.view.path} />
      </p>
      {rows.length === 0 ? (
        <Empty>The source has no rows yet.</Empty>
      ) : (
        <ErrorBoundary
          fallback={(message) => (
            <p role="alert" className="font-mono text-xs text-danger">
              The chart couldn't be loaded: {message}
            </p>
          )}
        >
          <Suspense
            fallback={
              <p aria-busy="true" className="text-muted">
                Loading the chart…
              </p>
            }
          >
            <Chart chart={props.view.chart} rows={rows} />
          </Suspense>
        </ErrorBoundary>
      )}
    </Panel>
  );
}

export function ViewsPage(props: { readonly snapshot: VaultSnapshot; readonly name?: string | undefined }) {
  const pages = props.snapshot.views.filter((v) => v.placement === "page");
  if (props.name !== undefined) {
    const view = pages.find((v) => v.name === props.name);
    if (view === undefined) {
      return (
        <>
          <PageHeader title={props.name} />
          <Empty>No page view with that name. Views live in .lares/views/.</Empty>
        </>
      );
    }
    return (
      <>
        <PageHeader
          title={view.title}
          context={view.description}
          controls={
            <a className="text-accent underline" href={href({ view: "views" })}>
              All views
            </a>
          }
        />
        <ViewChart view={view} snapshot={props.snapshot} />
        <div className="mt-6">
          <CustomizeButton
            label="Customize this view"
            snapshot={props.snapshot}
            target={{ kind: "edit-view", view: view.name }}
          />
        </div>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Views" context="Charts declared in .lares/views/" />
      {pages.length === 0 ? (
        <Empty>
          No views yet. A view is a file <code className="font-mono">.lares/views/&lt;name&gt;.view.yaml</code> with a
          source and a Vega-Lite chart. Use New view below to get a prompt for your agent.
        </Empty>
      ) : (
        <Panel>
          <ul>
            {pages.map((v) => (
              <li key={v.name} className="flex h-9 items-center gap-3 border-b border-line px-3 last:border-b-0">
                <a
                  className="min-w-0 flex-1 truncate text-accent hover:underline"
                  href={href({ view: "views", name: v.name })}
                >
                  {v.title}
                </a>
                <span className="text-xs text-muted">{sourceLabel(v)}</span>
                <SourceRef path={v.path} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className="mt-6">
        <CustomizeButton label="New view" snapshot={props.snapshot} target={{ kind: "new-view", placement: "page" }} />
      </div>
    </>
  );
}
