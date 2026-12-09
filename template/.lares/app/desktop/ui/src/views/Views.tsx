/**
 * Views (LARES-042, spec/ui.md "Views"): declarative Vega-Lite charts from `.lares/views/`. The page lists every
 * view as a card with a live thumbnail, and says where each one appears (its own page, or an area page). Vega
 * loads only when a chart is on screen.
 */
import { type VaultPath, type VaultSnapshot, type ViewRecord, viewRows } from "@lares/core";
import ChartColumn from "lucide-react/icons/chart-column";
import FolderOpen from "lucide-react/icons/folder-open";
import { useMemo } from "react";
import { Empty, PageHeader } from "../components/common.tsx";
import { PromptButton } from "../components/PromptDialog.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card } from "../components/ui/card.tsx";
import { areas, viewSource } from "../lib/vault-model.ts";
import { href } from "../router.ts";
import { ViewChart, ViewThumb, viewKindLabel } from "./ViewKinds.tsx";

function ViewCard(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot; readonly area?: string }) {
  const { view } = props;
  const rows = useMemo(() => viewRows(view, props.snapshot), [view, props.snapshot]);
  return (
    <li
      data-view-card={view.name}
      data-view-kind={view.kind}
      data-single-colour={
        (view.chart?.["encoding"] as { color?: { value?: unknown } } | undefined)?.color?.value !== undefined
          ? ""
          : undefined
      }
    >
      <a
        href={href({ view: "views", name: view.name })}
        className="group block h-full rounded-xl outline-none focus-visible:outline-2"
      >
        <Card className="transition-quick flex h-full flex-col overflow-hidden group-hover:border-primary/40 group-hover:shadow-sm">
          <div className="pointer-events-none h-32 overflow-hidden border-b bg-muted/40 px-5 pt-4 pb-3">
            <ViewThumb view={view} snapshot={props.snapshot} />
          </div>
          <div className="flex flex-1 flex-col gap-1 p-4">
            <h2 className="leading-snug font-semibold group-hover:text-primary">{view.title}</h2>
            <p className="text-xs text-muted-foreground">
              {viewKindLabel(view)} · {viewSource(view)} · {rows.length} {rows.length === 1 ? "row" : "rows"}
            </p>
            <div className="mt-auto pt-2">
              {typeof view.placement === "object" ? (
                <Badge tone="neutral" className="font-normal">
                  <FolderOpen aria-hidden="true" />
                  On {props.area ?? view.placement.area}
                  {view.placement.tab !== undefined ? ` · ${view.placement.tab}` : ""}
                </Badge>
              ) : (
                <Badge tone="primary" className="font-normal">
                  <ChartColumn aria-hidden="true" />
                  Own page
                </Badge>
              )}
            </div>
          </div>
        </Card>
      </a>
    </li>
  );
}

export function ViewsPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly name?: string | undefined;
}) {
  const { views } = props.snapshot;
  const areaTitles = new Map(areas(props.snapshot, props.files).map((a) => [a.name, a.title]));
  if (props.name !== undefined) {
    const view = views.find((v) => v.name === props.name);
    if (view === undefined) {
      return (
        <>
          <PageHeader back={{ href: href({ view: "views" }), label: "Back to Views" }} title={props.name} />
          <Empty icon={<ChartColumn />} title="No view with that name">
            Views live in <code className="font-mono">.lares/views/</code>.
          </Empty>
        </>
      );
    }
    const area = typeof view.placement === "object" ? view.placement.area : undefined;
    return (
      <>
        <PageHeader
          back={{ href: href({ view: "views" }), label: "Back to Views" }}
          title={view.title}
          {...(view.description !== undefined ? { lead: view.description } : {})}
          meta={
            area !== undefined ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Shown on the{" "}
                <a className="font-medium text-primary hover:underline" href={href({ view: "areas", area })}>
                  {areaTitles.get(area) ?? area}
                </a>{" "}
                area page.
              </p>
            ) : undefined
          }
          actions={<PromptButton label="Customize this view" target={{ kind: "edit-view", view: view.name }} />}
        />
        <ViewChart view={view} snapshot={props.snapshot} />
      </>
    );
  }
  const pages = views.filter((v) => v.placement === "page").length;
  return (
    <>
      <PageHeader
        title="Views"
        description={
          views.length === 0
            ? "Charts, tables, numbers and boards declared in the vault."
            : `${views.length} views: ${pages} on their own page, ${views.length - pages} on area pages.`
        }
        actions={<PromptButton label="New view" target={{ kind: "new-view", placement: "page" }} />}
      />
      {views.length === 0 ? (
        <Empty icon={<ChartColumn />} title="No views yet">
          A view is a file <code className="font-mono">.lares/views/&lt;name&gt;.view.yaml</code> with a source and a
          Vega-Lite chart. Use New view to get a prompt for your agent.
        </Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {views.map((v) => (
            <ViewCard
              key={v.name}
              view={v}
              snapshot={props.snapshot}
              {...(typeof v.placement === "object"
                ? { area: areaTitles.get(v.placement.area) ?? v.placement.area }
                : {})}
            />
          ))}
        </ul>
      )}
    </>
  );
}
