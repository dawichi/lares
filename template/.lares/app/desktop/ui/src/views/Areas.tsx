/**
 * Areas (spec/ui.md, Views 2): every `areas/<name>/status.md` as a card, and as a page with its summary, its
 * Markdown body (links to other vault pages open here) and the views placed on it. Notes linked from an area
 * open as their own page. File paths stay out of the way: in the page menu, or shown with the Source references
 * setting.
 */
import { parseMarkdown, type VaultPath, type VaultSnapshot, type ViewRecord } from "@lares/core";
import ChartColumn from "lucide-react/icons/chart-column";
import Copy from "lucide-react/icons/copy";
import Ellipsis from "lucide-react/icons/ellipsis";
import FileText from "lucide-react/icons/file-text";
import FolderOpen from "lucide-react/icons/folder-open";
import History from "lucide-react/icons/history";
import Sparkles from "lucide-react/icons/sparkles";
import { useMemo, useState } from "react";
import { Empty, PageHeader, SectionTitle, SourceRef, useShowReferences } from "../components/common.tsx";
import { PromptButton, PromptDialog } from "../components/PromptDialog.tsx";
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
import { useCopy } from "../components/ui/toast.tsx";
import { relative } from "../dates.ts";
import { humanize, leadingTitle, resolveLink, withoutLeadingTitle } from "../lib/vault-links.ts";
import { type Area, areas, linkTargets, noteBody } from "../lib/vault-model.ts";
import { Markdown } from "../markdown.tsx";
import { href } from "../router.ts";
import { useDates } from "../settings.tsx";
import { useVault } from "../vault.tsx";
import { ViewChart } from "./Views.tsx";

const HIDDEN_FIELDS = new Set(["type", "area", "updated", "summary"]);

const show = (value: unknown) =>
  typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : JSON.stringify(value);

/** The page menu: the file behind the page, for the user or their agent. */
function FileMenu(props: { readonly path: string; readonly label: string }) {
  const copy = useCopy();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" aria-label={`More for ${props.label}`} data-page-menu="">
          <Ellipsis aria-hidden="true" size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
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

function useLinks(from: string) {
  const { state } = useVault();
  const targets = useMemo(
    () => (state.kind === "ready" ? linkTargets(state.snapshot) : { notes: new Set<string>(), tables: new Map() }),
    [state],
  );
  return (target: string) => resolveLink(from, target, targets);
}

/** A view on an area page: the chart in a card, with "Customize this view" in its menu. */
function AreaView(props: { readonly view: ViewRecord; readonly snapshot: VaultSnapshot }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={props.view.title}>
      <ViewChart
        view={props.view}
        snapshot={props.snapshot}
        heading
        menu={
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
              <DropdownMenuItem asChild>
                <a href={href({ view: "views", name: props.view.name })}>
                  <ChartColumn aria-hidden="true" />
                  Open on its own
                </a>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <PromptDialog target={{ kind: "edit-view", view: props.view.name }} open={open} onOpenChange={setOpen} />
    </section>
  );
}

function AreaDetail(props: {
  readonly area: Area;
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly today: string;
}) {
  const { area, snapshot } = props;
  const dates = useDates();
  const references = useShowReferences();
  const links = useLinks(area.note.path);
  const body = withoutLeadingTitle(noteBody(area.note, props.files));
  const fields = Object.entries(area.note.frontmatter).filter(([k]) => !HIDDEN_FIELDS.has(k));
  return (
    <>
      <PageHeader
        back={{ href: href({ view: "areas" }), label: "Back to Areas" }}
        title={area.title}
        {...(area.summary !== undefined ? { description: area.summary } : {})}
        meta={
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {area.updated !== undefined && (
              <span className="tabular">
                Updated {dates.date(area.updated, { weekday: false })} · {relative(props.today, area.updated)}
              </span>
            )}
            {references && <SourceRef path={area.note.path} />}
          </p>
        }
        actions={
          <>
            <PromptButton
              label="Add a view to this area"
              target={{ kind: "new-view", placement: { area: area.name } }}
            />
            <FileMenu path={area.note.path} label={area.title} />
          </>
        }
      />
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
      <div className="flex flex-col gap-8">
        {body.trim() === "" ? (
          <Empty icon={<FileText />}>This status note has no text yet.</Empty>
        ) : (
          <article data-note-body="">
            <Markdown text={body} links={links} />
          </article>
        )}
        {area.views.length > 0 && (
          <section aria-labelledby="area-views">
            <SectionTitle id="area-views">Views</SectionTitle>
            <div className="grid gap-4 lg:grid-cols-2">
              {area.views.map((v) => (
                <AreaView key={v.name} view={v} snapshot={snapshot} />
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

export function AreasPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly area?: string | undefined;
}) {
  const { state } = useVault();
  const today = state.kind === "ready" ? state.today : "";
  const dates = useDates();
  const list = areas(props.snapshot, props.files);

  if (props.area !== undefined) {
    const selected = list.find((a) => a.name === props.area);
    if (selected === undefined) {
      return (
        <>
          <PageHeader back={{ href: href({ view: "areas" }), label: "Back to Areas" }} title={humanize(props.area)} />
          <Empty icon={<FolderOpen />} title="No such area">
            This vault has no <code className="font-mono">areas/{props.area}/status.md</code>.
          </Empty>
        </>
      );
    }
    return <AreaDetail area={selected} snapshot={props.snapshot} files={props.files} today={today} />;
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
              <a
                href={href({ view: "areas", area: area.name })}
                className="group block h-full rounded-xl outline-none focus-visible:outline-2"
              >
                <Card className="transition-quick flex h-full flex-col group-hover:border-primary/40 group-hover:shadow-sm">
                  <CardContent className="flex flex-1 flex-col gap-2 pt-4">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="font-semibold group-hover:text-primary">{area.title}</h2>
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
        <Empty icon={<FileText />}>This page isn't in the vault, or the dashboard isn't allowed to read it.</Empty>
      </>
    );
  }
  const parsed = parseMarkdown(props.path as VaultPath, text);
  const fileName = props.path.split("/").at(-1) ?? props.path;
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
        {...(summary !== undefined ? { description: summary } : {})}
        {...(references ? { meta: <SourceRef path={props.path} className="mt-2 block" /> } : {})}
        actions={<FileMenu path={props.path} label={title} />}
      />
      <article data-note-body="">
        <Markdown text={withoutLeadingTitle(parsed.body)} links={links} />
      </article>
    </>
  );
}
