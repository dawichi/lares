/**
 * Views (LARES-042, spec/ui.md "Views"): declarative Vega-Lite charts from `.lares/views/`. The page lists every
 * view as a card with a live thumbnail, and says where each one appears (its own page, or an area page). Vega
 * loads only when a chart is on screen.
 */
import { type VaultPath, type VaultSnapshot, type ViewRecord, viewRows } from "@lares/core";
import ChartColumn from "lucide-react/icons/chart-column";
import FolderOpen from "lucide-react/icons/folder-open";
import { useId, useMemo } from "react";
import { AreaIcon } from "../components/AreaIcon.tsx";
import { Empty, PageHeader } from "../components/common.tsx";
import { PromptButton } from "../components/PromptDialog.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card } from "../components/ui/card.tsx";
import { type Area, areas, viewSource } from "../lib/vault-model.ts";
import { groupViews, type ViewGroup, viewHome } from "../lib/view-groups.ts";
import { href } from "../router.ts";
import { ViewChart, ViewThumb, viewKindLabel } from "./ViewKinds.tsx";

function ViewCard(props: {
  readonly view: ViewRecord;
  readonly snapshot: VaultSnapshot;
  readonly group: string;
  /** The tab label, shown when the group's views sit on several tabs; absent when the heading already says it all. */
  readonly tab?: string | undefined;
}) {
  const { view } = props;
  const rows = useMemo(() => viewRows(view, props.snapshot), [view, props.snapshot]);
  return (
    <li
      data-view-card={view.name}
      data-view-group={props.group}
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
            <h3 className="leading-snug font-semibold group-hover:text-primary">{view.title}</h3>
            <p className="text-xs text-muted-foreground">
              {viewKindLabel(view)} · {viewSource(view)} · {rows.length} {rows.length === 1 ? "row" : "rows"}
            </p>
            <div className="mt-auto pt-2">
              {props.tab !== undefined && (
                <Badge tone="neutral" className="font-normal">
                  <FolderOpen aria-hidden="true" />
                  {props.tab}
                </Badge>
              )}
            </div>
          </div>
        </Card>
      </a>
    </li>
  );
}

function ViewGroupSection(props: {
  readonly group: ViewGroup;
  readonly snapshot: VaultSnapshot;
  readonly areas: readonly Area[];
}) {
  const { group } = props;
  const area = group.area === undefined ? undefined : props.areas.find((a) => a.name === group.area);
  const id = useId();
  return (
    <section aria-labelledby={id} data-view-group-section={group.key}>
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {group.area !== undefined ? (
          <a className="hover:text-primary hover:underline" href={href({ view: "areas", area: group.area })}>
            <AreaIcon icon={area?.icon} color={area?.color} size={18} className="mr-2 inline-block align-[-0.15em]" />
            {group.title}
          </a>
        ) : (
          group.title
        )}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {group.views.map((entry) => (
          <ViewCard
            key={entry.view.name}
            view={entry.view}
            snapshot={props.snapshot}
            group={group.key}
            tab={group.showTabs ? entry.tab?.label : undefined}
          />
        ))}
      </ul>
    </section>
  );
}

export function ViewsPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly name?: string | undefined;
}) {
  const { views } = props.snapshot;
  const areaList = areas(props.snapshot, props.files);
  const areaTitles = new Map(areaList.map((a) => [a.name, a.title]));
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
    const placed = typeof view.placement === "object" ? view.placement.area : undefined;
    const home = viewHome(props.snapshot, areaList, view);
    return (
      <>
        <PageHeader
          back={{ href: href({ view: "views" }), label: "Back to Views" }}
          title={view.title}
          {...(view.description !== undefined ? { lead: view.description } : {})}
          meta={
            placed !== undefined ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Shown on the{" "}
                {home !== undefined ? (
                  <a className="font-medium text-primary hover:underline" href={href(home.route)}>
                    {home.title}
                  </a>
                ) : (
                  <span className="font-medium">{areaTitles.get(placed) ?? placed}</span>
                )}{" "}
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
        <div className="flex flex-col gap-8">
          {groupViews(props.snapshot, areaList).map((group) => (
            <ViewGroupSection key={group.key} group={group} snapshot={props.snapshot} areas={areaList} />
          ))}
        </div>
      )}
    </>
  );
}
