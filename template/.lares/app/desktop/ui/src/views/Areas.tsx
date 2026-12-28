/**
 * Areas (spec/ui.md, Views 2): every `areas/<name>/status.md` as a card, and as a page with its summary, its
 * Markdown body (links to other pages open here) and the views placed on it. A tab with an approved page
 * (`pages:` in status.md, v0.5.0) shows its page instead: Markdown text with the views its `lares-view` fences
 * place, then the views no fence names; Overview then keeps the status note in a disclosure. Notes linked from an
 * area open as their own page. File paths stay out of the way: in the page menu, or shown with the Source
 * references setting.
 */
import {
  type AreaTab,
  areaTabs,
  areaViewOrder,
  parseMarkdown,
  readPages,
  type VaultPath,
  type VaultSnapshot,
  type ViewRecord,
} from "@lares/core";
import ChartColumn from "lucide-react/icons/chart-column";
import Copy from "lucide-react/icons/copy";
import Ellipsis from "lucide-react/icons/ellipsis";
import FileText from "lucide-react/icons/file-text";
import FolderOpen from "lucide-react/icons/folder-open";
import History from "lucide-react/icons/history";
import Maximize2 from "lucide-react/icons/maximize-2";
import Sparkles from "lucide-react/icons/sparkles";
import { type ReactNode, useMemo, useState } from "react";
import { AreaIcon, AreaTitle } from "../components/AreaIcon.tsx";
import { AreaPageBlocks } from "../components/AreaPageBlocks.tsx";
import { Empty, PageHeader, SectionTitle, SourceRef, useShowReferences } from "../components/common.tsx";
import { PromptButton, PromptDialog } from "../components/PromptDialog.tsx";
import { SidebarAction } from "../components/SidebarAction.tsx";
import { Badge } from "../components/ui/badge.tsx";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "../components/ui/breadcrumb.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { NativeSelect } from "../components/ui/input.tsx";
import { useCopy } from "../components/ui/toast.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip.tsx";
import { relative } from "../dates.ts";
import { areaPageBlocks, pageLinkBase, routeParam } from "../lib/area-page-model.ts";
import { resolveLocalDocument } from "../lib/local-documents.ts";
import { cn } from "../lib/utils.ts";
import { humanize, leadingTitle, resolveLink, withoutLeadingTitle } from "../lib/vault-links.ts";
import { type Area, areas, linkTargets, noteBody, tables, viewSpansRow } from "../lib/vault-model.ts";
import { areaTabRoute } from "../lib/view-groups.ts";
import { type LinkResolver, Markdown } from "../markdown.tsx";
import { href } from "../router.ts";
import { useDates } from "../settings.tsx";
import { useVault } from "../vault.tsx";
import { TableView } from "./Data.tsx";
import { StatTableCard, ViewChart } from "./ViewKinds.tsx";

const HIDDEN_FIELDS = new Set(["type", "area", "updated", "summary", "tabs", "view_order", "pages", "icon", "color"]);

const show = (value: unknown) =>
  typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : JSON.stringify(value);

/** The page menu: the file behind the page, for the user or their agent. `actions` come before the file items. */
function FileMenu(props: { readonly path: string; readonly label: string; readonly actions?: ReactNode }) {
  const copy = useCopy();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" aria-label={`More for ${props.label}`} data-page-menu="">
          <Ellipsis aria-hidden="true" size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {props.actions !== undefined && (
          <>
            {props.actions}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="font-mono">{props.path}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => copy(props.path, "File path")}>
          <Copy aria-hidden="true" />
          Copy file path
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={href({ view: "changes" })}>
            <History aria-hidden="true" />
            Recent changes
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The links of the Markdown in the file at `from`: pages and tables open inside the dashboard and, on the desktop,
 * local documents open as chips, all relative to that file's own folder (a composed page's folder, not the area's).
 */
function useLinks(from: string): LinkResolver {
  const { state } = useVault();
  return useMemo(() => {
    const targets =
      state.kind === "ready" ? linkTargets(state.snapshot) : { notes: new Set<string>(), tables: new Map() };
    const documents = state.kind === "ready" ? state.documents : new Set<string>();
    return Object.assign((target: string) => resolveLink(from, target, targets), {
      document: (target: string) => resolveLocalDocument(from, target, documents),
    });
  }, [state, from]);
}

/**
 * A view's actions on an area page: expand it on its own page, then a menu with "Customize this view" and the
 * sidebar pin. Every view has its own, whether it stands alone (`AreaView`) or is half of a card (`AreaPageCard`).
 */
export function AreaViewMenu(props: { readonly view: ViewRecord }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" asChild>
            <a
              href={href({ view: "views", name: props.view.name })}
              aria-label={`Open ${props.view.title} on its own`}
              data-expand-view={props.view.name}
            >
              <Maximize2 aria-hidden="true" size={16} />
            </a>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Expand view</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`More for ${props.view.title}`}>
            <Ellipsis aria-hidden="true" size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen(true)}>
            <Sparkles aria-hidden="true" />
            Customize this view
          </DropdownMenuItem>
          <SidebarAction
            route={routeParam(href({ view: "views", name: props.view.name }))}
            label={props.view.title}
            action="pin"
            menu
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <PromptDialog target={{ kind: "edit-view", view: props.view.name }} open={open} onOpenChange={setOpen} />
    </div>
  );
}

/** A view on an area page: the chart in a card, with its actions (`AreaViewMenu`). */
function AreaView(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  return (
    <section aria-label={props.view.title} data-page-block={props.view.title} data-page-kind="view">
      <ViewChart view={props.view} snapshot={props.snapshot} heading menu={<AreaViewMenu view={props.view} />} />
    </section>
  );
}

/**
 * A `lares-card` block of an area page: one card headed by its stat, with its table as a second section. Both views
 * keep their own actions, and the card is one block of the page outline (it is labelled by the stat).
 */
export function AreaPageCard(props: {
  readonly stat: ViewRecord;
  readonly table: ViewRecord;
  readonly snapshot: VaultSnapshot;
}) {
  return (
    <StatTableCard
      stat={props.stat}
      table={props.table}
      snapshot={props.snapshot}
      menu={(view) => <AreaViewMenu view={view} />}
    />
  );
}

/** The views of one tab: normal charts two by two, wide charts alone, tables, numbers and boards full width. */
function ViewGrid(props: { readonly views: readonly ViewRecord[]; readonly snapshot: VaultSnapshot }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {props.views.map((v) => (
        <div key={v.name} className={viewSpansRow(v) ? "lg:col-span-2" : ""}>
          <AreaView view={v} snapshot={props.snapshot} />
        </div>
      ))}
    </div>
  );
}

type DataTable = AreaTab["tables"][number];

/** A table's identity: by path (and kind), never by position, so a refresh that adds or removes a file keeps it. */
const tableKey = (t: DataTable) => `${t.kind}/${t.path}`;

/**
 * The picker label of each table of an area, by `tableKey`. A name stays as it is unless another table of the area
 * has the same name; those show their path inside the area (`loops.md`, `archive/loops.md`) so they can be told apart.
 */
export function dataTableLabels(area: string, list: readonly DataTable[]): ReadonlyMap<string, string> {
  const prefix = `areas/${area}/`;
  const counts = new Map<string, number>();
  for (const t of list) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
  return new Map(
    list.map((t) => [
      tableKey(t),
      (counts.get(t.name) ?? 0) > 1 ? (t.path.startsWith(prefix) ? t.path.slice(prefix.length) : t.path) : t.name,
    ]),
  );
}

/** The Data tab: the area's registries and datasets, one at a time, as in Raw data. */
export function DataTab(props: { readonly area: string; readonly tab: AreaTab; readonly snapshot: VaultSnapshot }) {
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const all = tables(props.snapshot);
  // The chosen file by path; one that has gone away (or none chosen yet) falls back to the first the tab lists.
  const chosen = props.tab.tables.find((t) => tableKey(t) === selected) ?? props.tab.tables[0];
  // By path: two areas (or an area and the root) may hold registries of one schema.
  const table = all.find((t) => t.kind === chosen?.kind && t.path === chosen.path);
  const labels = dataTableLabels(props.area, props.tab.tables);
  return (
    <div className="flex flex-col gap-4" data-area-data="">
      {props.tab.tables.length > 1 && chosen !== undefined && (
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0 text-muted-foreground">Table</span>
          <NativeSelect
            className="min-w-0 max-w-full"
            value={tableKey(chosen)}
            onChange={(e) => setSelected(e.target.value)}
          >
            {props.tab.tables.map((t) => (
              <option key={tableKey(t)} value={tableKey(t)}>
                {labels.get(tableKey(t))}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      {table !== undefined && <TableView key={tableKey(table)} table={table} embedded />}
    </div>
  );
}

/** In-page tabs, as links: each tab is part of the route, so back, forward and reload keep it. */
function AreaTabs(props: { readonly area: string; readonly tabs: readonly AreaTab[]; readonly current: string }) {
  return (
    <nav aria-label="Area sections" className="-mt-2 mb-6 border-b" data-area-tabs="">
      <ul className="-mb-px flex gap-1 overflow-x-auto">
        {props.tabs.map((t) => {
          const active = t.slug === props.current;
          return (
            <li key={t.slug}>
              <a
                href={href(areaTabRoute(props.area, props.tabs, t))}
                aria-current={active ? "page" : undefined}
                data-area-tab={t.slug}
                className={cn(
                  "transition-quick flex h-10 items-center gap-2 border-b-2 px-3 text-sm whitespace-nowrap",
                  active
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:border-input hover:text-foreground",
                )}
              >
                {t.label}
                {t.kind === "views" && (t.page === undefined || t.views.length > 0) && (
                  <span className="tabular rounded bg-accent px-1 font-mono text-[0.625rem]">{t.views.length}</span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * True when the area's `view_order` lists views of this tab: the owner chose an order, so the tab shows its views
 * as one ordered grid (core already sorted `tab.views`). Without a list, or with only names that aren't on the
 * tab, the stock layout stays.
 */
function hasViewOrder(snapshot: VaultSnapshot, area: string, tab: AreaTab): boolean {
  const names = new Set(tab.views.map((v) => v.name));
  return (areaViewOrder(snapshot, area).get(tab.slug) ?? []).some((name) => names.has(name));
}

function AreaDetail(props: {
  readonly area: Area;
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly today: string;
  readonly tab: string | undefined;
}) {
  const { area, snapshot } = props;
  const dates = useDates();
  const references = useShowReferences();
  const links = useLinks(area.note.path);
  const body = withoutLeadingTitle(noteBody(area.note, props.files));
  const fields = Object.entries(area.note.frontmatter).filter(([k]) => !HIDDEN_FIELDS.has(k));
  const tabs = areaTabs(snapshot, area.name);
  const current = tabs.find((t) => t.slug === props.tab) ?? tabs[0];
  const tabLabel = current?.kind === "views" ? current.label : undefined;
  const ordered = current !== undefined && current.kind === "overview" && hasViewOrder(snapshot, area.name, current);
  // An approved page (v0.5.0) composes its tab; without a page the dashboard can read, the tab is shown as before.
  const pageBlocks =
    current === undefined || current.kind === "data" ? undefined : areaPageBlocks(current, props.files);
  // A composed page's text resolves its links from the page's own file; the status note keeps its own folder.
  const pageLinks = useLinks(pageLinkBase(current, pageBlocks, area.note.path));
  // A tab whose page is declared but cannot be shown (missing, private, unreadable) and has no views of its own.
  const pageDeclared =
    current !== undefined && readPages(area.note.frontmatter).pages.some((p) => p.slug === current.slug);
  const renderView = (v: ViewRecord) => <AreaView view={v} snapshot={snapshot} />;
  const renderCard = (stat: ViewRecord, table: ViewRecord) => (
    <AreaPageCard stat={stat} table={table} snapshot={snapshot} />
  );
  const areaRoute = routeParam(href({ view: "areas", area: area.name }));
  const tabRoute = current === undefined ? areaRoute : routeParam(href(areaTabRoute(area.name, tabs, current)));
  const tabName = current === undefined ? area.title : `${area.title}: ${current.label}`;
  return (
    <>
      <PageHeader
        back={{ href: href({ view: "areas" }), label: "Back to Areas" }}
        title={<AreaTitle icon={area.icon} color={area.color} title={area.title} />}
        {...(area.updated !== undefined
          ? {
              description: `Updated ${dates.date(area.updated, { weekday: false })} · ${relative(props.today, area.updated)}`,
            }
          : {})}
        {...(area.summary !== undefined ? { lead: area.summary } : {})}
        {...(references ? { meta: <SourceRef path={area.note.path} className="mt-2 block" /> } : {})}
        actions={
          <>
            <PromptButton
              label={tabLabel === undefined ? "Add a view to this area" : `Add a view to ${tabLabel}`}
              target={{
                kind: "new-view",
                placement: { area: area.name, ...(tabLabel !== undefined ? { tab: tabLabel } : {}) },
              }}
            />
            <FileMenu
              path={area.note.path}
              label={area.title}
              actions={
                <>
                  <SidebarAction route={tabRoute} label={tabName} action="pin" menu />
                  <SidebarAction route={areaRoute} label={area.title} action="promote" menu />
                  <SidebarAction route={areaRoute} label={area.title} action="group" menu />
                  {current?.kind !== "data" && <SidebarAction route={tabRoute} label={tabName} action="compose" menu />}
                </>
              }
            />
          </>
        }
      />
      {tabs.length > 1 && current !== undefined && <AreaTabs area={area.name} tabs={tabs} current={current.slug} />}
      {current === undefined || current.kind === "overview" ? (
        <>
          {fields.length > 0 && (
            <dl className="mb-6 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm" data-area-fields="">
              {fields.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="text-muted-foreground">{humanize(key)}</dt>
                  <dd className="tabular">{show(value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {pageBlocks !== undefined ? (
            <div className="flex flex-col gap-8" data-area-page={current?.slug} data-page-title={current?.label}>
              <AreaPageBlocks blocks={pageBlocks} links={pageLinks} renderView={renderView} renderCard={renderCard} />
              {body.trim() !== "" && (
                // The status note stays one click away on a custom Overview.
                <details
                  className="rounded-lg border px-4 py-3"
                  data-status-body=""
                  data-page-block="Status note"
                  data-page-kind="markdown"
                >
                  <summary className="cursor-pointer text-sm font-medium">Status note</summary>
                  <article data-note-body="" className="mt-3">
                    <Markdown text={body} links={links} />
                  </article>
                </details>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-8">
              {!ordered &&
                (current?.views.filter((v) => v.kind === "stat") ?? []).map((v) => (
                  <AreaView key={v.name} view={v} snapshot={snapshot} />
                ))}
              {area.unreadable === true ? (
                <Empty icon={<FileText />} title="Status can't be read">
                  Lares can't read <code className="font-mono">{area.note.path}</code> as a status note, so nothing of
                  it is shown. Data issues says why.
                </Empty>
              ) : body.trim() === "" ? (
                <Empty icon={<FileText />}>This status note has no text yet.</Empty>
              ) : (
                <article data-note-body="" data-page-block="Status note" data-page-kind="markdown">
                  <Markdown text={body} links={links} />
                </article>
              )}
              {(ordered
                ? (current?.views.length ?? 0)
                : (current?.views.filter((v) => v.kind !== "stat").length ?? 0)) > 0 && (
                <section aria-labelledby="area-views" data-area-views-ordered={ordered ? "" : undefined}>
                  <SectionTitle id="area-views">Views</SectionTitle>
                  <ViewGrid
                    views={ordered ? (current?.views ?? []) : (current?.views.filter((v) => v.kind !== "stat") ?? [])}
                    snapshot={snapshot}
                  />
                </section>
              )}
            </div>
          )}
        </>
      ) : current.kind === "data" ? (
        <DataTab area={area.name} tab={current} snapshot={snapshot} />
      ) : pageBlocks !== undefined ? (
        <div data-area-page={current.slug} data-page-title={current.label}>
          <AreaPageBlocks blocks={pageBlocks} links={pageLinks} renderView={renderView} renderCard={renderCard} />
        </div>
      ) : current.views.length === 0 && pageDeclared ? (
        <Empty icon={<FileText />} title={`${current.label} has nothing to show`}>
          The page for this tab is missing or can't be shown here. Ask your agent to check it, or use "Add a view to{" "}
          {current.label}".
        </Empty>
      ) : current.views.length === 0 ? (
        <Empty icon={<ChartColumn />} title={`Nothing on ${current.label} yet`}>
          A view joins this tab with{" "}
          <code className="font-mono">placement: {`{ area: ${area.name}, tab: ${current.label} }`}</code>. Use "Add a
          view to {current.label}" to get a prompt for your agent.
        </Empty>
      ) : (
        <div data-area-tab-views={current.slug}>
          <ViewGrid views={current.views} snapshot={snapshot} />
        </div>
      )}
    </>
  );
}

/**
 * An area as a card: its icon and colour, title, number of views, summary and last update, linking to the area. The
 * Areas page lists one per area and a group's page lists one per member area (`title` is then the label its pin
 * gives it).
 */
export function AreaCard(props: { readonly area: Area; readonly title?: string }) {
  const { area } = props;
  const dates = useDates();
  return (
    <a
      href={href({ view: "areas", area: area.name })}
      className="group block h-full rounded-xl outline-none focus-visible:outline-2"
    >
      <Card className="transition-quick flex h-full flex-col group-hover:border-primary/40 group-hover:shadow-sm">
        <CardContent className="flex flex-1 flex-col gap-2 pt-4">
          <div className="flex items-start justify-between gap-3">
            <h2 className="flex min-w-0 items-center gap-2 font-semibold group-hover:text-primary">
              <AreaIcon icon={area.icon} color={area.color} size={18} />
              <span className="min-w-0">{props.title ?? area.title}</span>
            </h2>
            {area.views.length > 0 && (
              <Badge tone="neutral" className="font-normal">
                <ChartColumn aria-hidden="true" />
                {area.views.length} {area.views.length === 1 ? "view" : "views"}
              </Badge>
            )}
          </div>
          <p className="line-clamp-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {area.summary ?? "No summary yet."}
          </p>
          {area.updated !== undefined && (
            <p className="tabular mt-auto pt-1 text-xs text-muted-foreground">
              Updated {dates.date(area.updated, { weekday: false })}
            </p>
          )}
        </CardContent>
      </Card>
    </a>
  );
}

export function AreasPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly area?: string | undefined;
  readonly tab?: string | undefined;
}) {
  const { state } = useVault();
  const today = state.kind === "ready" ? state.today : "";
  const list = areas(props.snapshot, props.files);

  if (props.area !== undefined) {
    const selected = list.find((a) => a.name === props.area);
    if (selected === undefined) {
      return (
        <>
          <PageHeader back={{ href: href({ view: "areas" }), label: "Back to Areas" }} title={humanize(props.area)} />
          <Empty icon={<FolderOpen />} title="No such area">
            Your brain has no <code className="font-mono">areas/{props.area}/status.md</code>.
          </Empty>
        </>
      );
    }
    return <AreaDetail area={selected} snapshot={props.snapshot} files={props.files} today={today} tab={props.tab} />;
  }

  return (
    <>
      <PageHeader
        title="Areas"
        description={`${list.length} ${list.length === 1 ? "area" : "areas"} of your life, each with its own status note.`}
      />
      {list.length === 0 ? (
        <Empty icon={<FolderOpen />} title="No areas yet">
          An area is a folder <code className="font-mono">areas/&lt;name&gt;/</code> with a{" "}
          <code className="font-mono">status.md</code>; modules create theirs when installed.
        </Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-area-cards="">
          {list.map((area) => (
            <li key={area.name}>
              <AreaCard area={area} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A note linked from an area (or any Markdown page the dashboard read): its text, with working links. */
export function NotePage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly path: string;
}) {
  const references = useShowReferences();
  const links = useLinks(props.path);
  const text = props.files.get(props.path as VaultPath);
  const area = /^areas\/([^/]+)\//.exec(props.path)?.[1];
  const areaInfo = area === undefined ? undefined : areas(props.snapshot, props.files).find((a) => a.name === area);
  const parent = areaInfo !== undefined ? href({ view: "areas", area: areaInfo.name }) : href({ view: "areas" });
  const parentLabel = areaInfo?.title ?? "Areas";
  if (text === undefined) {
    return (
      <>
        <PageHeader back={{ href: parent, label: `Back to ${parentLabel}` }} title="Page not found" />
        <Empty icon={<FileText />}>This page isn't in your brain, or the dashboard isn't allowed to show it.</Empty>
      </>
    );
  }
  const parsed = parseMarkdown(props.path as VaultPath, text);
  const fileName = props.path.split("/").at(-1) ?? props.path;
  // Fail closed: frontmatter that can't be read (invalid, never closed, a malformed --- edge) may mark the note
  // private, so nothing of it is shown, not even its title. Data issues names the problem.
  if (parsed.issues.length > 0) {
    return (
      <>
        <PageHeader back={{ href: parent, label: `Back to ${parentLabel}` }} title={humanize(fileName)} />
        <Empty icon={<FileText />} title="This note can't be shown">
          Its frontmatter can't be read, so it may be private. Data issues says what to fix.
        </Empty>
      </>
    );
  }
  const title = leadingTitle(parsed.body) ?? humanize(fileName);
  const summary = typeof parsed.frontmatter?.["summary"] === "string" ? parsed.frontmatter["summary"] : undefined;
  return (
    <>
      <PageHeader
        above={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href={href({ view: "areas" })}>Areas</BreadcrumbLink>
              </BreadcrumbItem>
              {areaInfo !== undefined && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbLink href={parent}>{areaInfo.title}</BreadcrumbLink>
                  </BreadcrumbItem>
                </>
              )}
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{title}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        back={{ href: parent, label: `Back to ${parentLabel}` }}
        title={title}
        {...(summary !== undefined ? { lead: summary } : {})}
        {...(references ? { meta: <SourceRef path={props.path} className="mt-2 block" /> } : {})}
        actions={<FileMenu path={props.path} label={title} />}
      />
      <article data-note-body="">
        <Markdown text={withoutLeadingTitle(parsed.body)} links={links} />
      </article>
    </>
  );
}
