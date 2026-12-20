/**
 * Views (LARES-042, spec/ui.md "Views"): declarative Vega-Lite charts from `.lares/views/`. The page lists every
 * view as a card with a live thumbnail. Standalone views (their own page) come first, in a section that always
 * exists: with none, it is a card with ideas and a prompt to explore them. Area views follow, one collapsible group
 * per area. Search and a type filter narrow both, and open the groups that still have matches. Vega loads only when
 * a chart is on screen.
 */
import { type VaultPath, type VaultSnapshot, type ViewRecord, viewRows } from "@lares/core";
import ChartColumn from "lucide-react/icons/chart-column";
import ChevronRight from "lucide-react/icons/chevron-right";
import FolderOpen from "lucide-react/icons/folder-open";
import Lightbulb from "lucide-react/icons/lightbulb";
import Search from "lucide-react/icons/search";
import { useId, useMemo, useState } from "react";
import { AreaIcon } from "../components/AreaIcon.tsx";
import { Empty, PageHeader, Toolbar } from "../components/common.tsx";
import { PromptButton } from "../components/PromptDialog.tsx";
import { SidebarAction, TextPromptDialog } from "../components/SidebarAction.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible.tsx";
import { Input, NativeSelect } from "../components/ui/input.tsx";
import { EXPLORE_IDEAS, exploreViewsPrompt } from "../lib/sidebar-prompts.ts";
import { cn } from "../lib/utils.ts";
import { type Area, areas, viewSource } from "../lib/vault-model.ts";
import {
  filterGroups,
  filterKey,
  groupStartsOpen,
  groupViews,
  isFiltering,
  NO_FILTER,
  sessionGroupMemory,
  VIEW_KIND_FILTERS,
  type ViewGroup,
  type ViewKindFilter,
  type ViewsFilter,
  viewHome,
} from "../lib/view-groups.ts";
import { href } from "../router.ts";
import { useSettings } from "../settings.tsx";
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
      className="group/card relative"
    >
      <a
        href={href({ view: "views", name: view.name })}
        className="group block h-full rounded-xl outline-none focus-visible:outline-2"
      >
        <Card className="transition-quick flex h-full flex-col overflow-hidden group-hover:border-primary/40 group-hover:shadow-sm">
          {/* A preview, not the view: no pointer events, and tall content fades out instead of being cut off. */}
          <div
            data-view-thumb=""
            className="pointer-events-none h-32 overflow-hidden border-b bg-muted/40 px-5 pt-4 pb-3 select-none [mask-image:linear-gradient(to_bottom,black_75%,transparent)]"
          >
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
      {/* Beside the link, not inside it: a button can't live in a link. */}
      <div className="transition-quick absolute top-2 right-2 rounded-md bg-card/90 opacity-0 shadow-xs focus-within:opacity-100 group-hover/card:opacity-100">
        <SidebarAction route={`views/${view.name}`} label={view.title} action="pin" />
      </div>
    </li>
  );
}

function CardGrid(props: { readonly group: ViewGroup; readonly snapshot: VaultSnapshot }) {
  const { group } = props;
  return (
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
  );
}

const countLabel = (n: number) => `${n} ${n === 1 ? "view" : "views"}`;

/** The standalone views: always the first section. */
function StandaloneSection(props: { readonly group: ViewGroup; readonly snapshot: VaultSnapshot }) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-view-group-section={props.group.key}>
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {props.group.title}
      </h2>
      <CardGrid group={props.group} snapshot={props.snapshot} />
    </section>
  );
}

/** What the standalone section shows when the Brain has none, even when area views exist. */
function StandaloneEmpty() {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section aria-labelledby={id} data-view-group-section="page" data-view-standalone-empty="">
      <h2 id={id} className="mb-3 text-lg font-semibold">
        Standalone views
      </h2>
      <Card className="flex flex-col gap-5 p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-[18px]">
            <ChartColumn aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-medium">No standalone views yet</p>
            <p className="mt-1 max-w-prose text-[0.8125rem] leading-relaxed text-muted-foreground">
              A standalone view has a page of its own under Views, and can be pinned to the sidebar. The views of area
              pages are listed below, by area. A view is a file{" "}
              <code className="font-mono">.lares/views/&lt;name&gt;.view.yaml</code> with a source; use New view to get
              a prompt for your agent.
            </p>
          </div>
        </div>
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Lightbulb aria-hidden="true" size={14} />
            Explore ideas
          </p>
          <ul className="grid gap-2 sm:grid-cols-2" data-explore-ideas="">
            {EXPLORE_IDEAS.map((idea) => (
              <li key={idea.title} className="rounded-lg border border-border-faint bg-muted/40 px-3 py-2">
                <p className="text-sm font-medium">{idea.title}</p>
                <p className="text-xs text-muted-foreground">{idea.hint}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
            <Lightbulb aria-hidden="true" size={16} strokeWidth={1.75} />
            Suggest views for my sources
          </Button>
          <span className="text-xs text-muted-foreground">
            You get a prompt to copy into your agent. It proposes ideas first and changes nothing until you agree.
          </span>
        </div>
      </Card>
      <TextPromptDialog
        title={exploreViewsPrompt().title}
        placeholder="For example: something about my spending"
        build={(want) => exploreViewsPrompt(want).text}
        open={open}
        onOpenChange={setOpen}
      />
    </section>
  );
}

/** One area's views, collapsible. The owner's choice is remembered for the session, per Brain. */
function AreaGroupSection(props: {
  readonly group: ViewGroup;
  readonly snapshot: VaultSnapshot;
  readonly areas: readonly Area[];
  readonly brain: string;
  readonly hasStandalone: boolean;
  readonly filter: ViewsFilter;
}) {
  const { group } = props;
  const area = group.area === undefined ? undefined : props.areas.find((a) => a.name === group.area);
  const id = useId();
  const filtering = isFiltering(props.filter);
  const key = filterKey(props.filter);
  const [chosen, setChosen] = useState<boolean | undefined>(() => sessionGroupMemory.read(props.brain, group.key));
  // A toggle made while a filter is on lasts until the filter changes, and is not remembered.
  const [during, setDuring] = useState<{ readonly key: string; readonly open: boolean } | null>(null);
  const open =
    filtering && during?.key === key
      ? during.open
      : groupStartsOpen({ filtering, remembered: chosen, hasStandalone: props.hasStandalone });
  const toggle = (next: boolean) => {
    if (filtering) {
      setDuring({ key, open: next });
      return;
    }
    sessionGroupMemory.write(props.brain, group.key, next);
    setChosen(next);
  };
  return (
    <Collapsible asChild open={open} onOpenChange={toggle}>
      <section aria-labelledby={id} data-view-group-section={group.key}>
        <div className="mb-3 flex items-center gap-2">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              data-view-group-toggle={group.key}
              aria-label={`${open ? "Collapse" : "Expand"} ${group.title}`}
              className="transition-quick flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2"
            >
              <ChevronRight
                aria-hidden="true"
                size={16}
                className={cn("transition-transform duration-150", open && "rotate-90")}
              />
            </button>
          </CollapsibleTrigger>
          <h2 id={id} className="text-lg font-semibold">
            {group.area !== undefined ? (
              <a className="hover:text-primary hover:underline" href={href({ view: "areas", area: group.area })}>
                <AreaIcon
                  icon={area?.icon}
                  color={area?.color}
                  size={18}
                  className="mr-2 inline-block align-[-0.15em]"
                />
                {group.title}
              </a>
            ) : (
              group.title
            )}
          </h2>
          <span className="tabular text-xs text-muted-foreground">{countLabel(group.views.length)}</span>
        </div>
        <CollapsibleContent>
          <CardGrid group={group} snapshot={props.snapshot} />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function ViewsToolbar(props: {
  readonly filter: ViewsFilter;
  readonly onChange: (filter: ViewsFilter) => void;
  readonly shown: number;
  readonly total: number;
}) {
  const filtering = isFiltering(props.filter);
  return (
    <Toolbar>
      <search className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
        <div className="relative min-w-56 max-w-md flex-1">
          <Search
            aria-hidden="true"
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="views-search"
            type="search"
            aria-label="Search views"
            placeholder="Search views"
            autoComplete="off"
            value={props.filter.query}
            onChange={(e) => props.onChange({ ...props.filter, query: e.target.value })}
            className="pl-9"
          />
        </div>
        <NativeSelect
          id="views-type"
          aria-label="Filter by type"
          value={props.filter.kind}
          onChange={(e) => props.onChange({ ...props.filter, kind: e.target.value as ViewKindFilter })}
        >
          {VIEW_KIND_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </NativeSelect>
        <span role="status" className="tabular text-xs text-muted-foreground">
          {filtering ? `${props.shown} of ${countLabel(props.total)}` : ""}
        </span>
      </search>
      <SidebarAction route="views" label="Views" action="customize" />
    </Toolbar>
  );
}

function ViewsOverview(props: { readonly snapshot: VaultSnapshot; readonly areas: readonly Area[] }) {
  const { brainScope } = useSettings();
  const brain = brainScope.kind === "ready" ? brainScope.id : "";
  const { views } = props.snapshot;
  const [filter, setFilter] = useState<ViewsFilter>(NO_FILTER);
  const all = useMemo(() => groupViews(props.snapshot, props.areas), [props.snapshot, props.areas]);
  const hasStandalone = all.some((g) => g.kind === "own-page");
  const shown = useMemo(() => filterGroups(all, filter), [all, filter]);
  const standalone = shown.find((g) => g.kind === "own-page");
  const rest = shown.filter((g) => g.kind !== "own-page");
  const shownCount = shown.reduce((n, g) => n + g.views.length, 0);
  const pages = views.filter((v) => v.placement === "page").length;
  const filtering = isFiltering(filter);
  return (
    <>
      <PageHeader
        title="Views"
        description={
          views.length === 0
            ? "Charts, tables, numbers and boards declared in this Brain."
            : `${countLabel(views.length)}: ${pages} standalone, ${views.length - pages} on area pages.`
        }
        actions={<PromptButton label="New view" target={{ kind: "new-view", placement: "page" }} />}
      />
      {views.length > 0 && (
        <ViewsToolbar filter={filter} onChange={setFilter} shown={shownCount} total={views.length} />
      )}
      <div className="flex flex-col gap-8">
        {standalone !== undefined ? (
          <StandaloneSection group={standalone} snapshot={props.snapshot} />
        ) : (
          !hasStandalone && <StandaloneEmpty />
        )}
        {rest.length > 0 && (
          <section aria-label="Area views" className="flex flex-col gap-6">
            <p className="-mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">Area views</p>
            {rest.map((group) => (
              <AreaGroupSection
                key={`${brain}:${group.key}`}
                group={group}
                snapshot={props.snapshot}
                areas={props.areas}
                brain={brain}
                hasStandalone={hasStandalone}
                filter={filter}
              />
            ))}
          </section>
        )}
        {filtering && shown.length === 0 && (
          <Empty icon={<Search />} title="No views match">
            Try other words, or choose All types.
          </Empty>
        )}
      </div>
    </>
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
  return <ViewsOverview snapshot={props.snapshot} areas={areaList} />;
}
