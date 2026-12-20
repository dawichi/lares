/**
 * The shell (spec/ui.md, Layout; spec/sidebar.md): a fixed sidebar with its own scroll, and the page beside it.
 * General (Daily, Agenda, Views) and Workspace (Areas, Budget and what `dashboard.sidebar` pins) on top; Brain at
 * the bottom (Knowledge, Raw data, Data issues with a count, Changes); then Hide brain, Settings and the collapse
 * button. The sidebar itself is built by `lib/sidebar-model.ts`: this file only draws it.
 */
import { appDisplayName } from "@lares/core";
import BookOpen from "lucide-react/icons/book-open";
import CalendarDays from "lucide-react/icons/calendar-days";
import ChartColumn from "lucide-react/icons/chart-column";
import ChevronRight from "lucide-react/icons/chevron-right";
import Database from "lucide-react/icons/database";
import EyeOff from "lucide-react/icons/eye-off";
import FolderOpen from "lucide-react/icons/folder-open";
import History from "lucide-react/icons/history";
import PiggyBank from "lucide-react/icons/piggy-bank";
import RefreshCw from "lucide-react/icons/refresh-cw";
import Settings from "lucide-react/icons/settings";
import Sun from "lucide-react/icons/sun";
import TriangleAlert from "lucide-react/icons/triangle-alert";
import { type ComponentType, type ReactNode, type SVGProps, useEffect, useMemo, useState } from "react";
import { identity } from "../lib/identity.ts";
import { routeLabel } from "../lib/route-label.ts";
import { buildSidebar, type IconPage, type NodeIcon, type SidebarNode } from "../lib/sidebar-model.ts";
import { cn } from "../lib/utils.ts";
import { areas } from "../lib/vault-model.ts";
import { href, type Route } from "../router.ts";
import { useSettings } from "../settings.tsx";
import { useVault } from "../vault.tsx";
import { AreaIcon } from "./AreaIcon.tsx";
import { DashboardSearch, forgetSearch } from "./DashboardSearch.tsx";
import { PageOutline } from "./PageOutline.tsx";
import { SidebarActionHost } from "./SidebarAction.tsx";
import { Button } from "./ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "./ui/sidebar.tsx";

const ICON = { "aria-hidden": true, strokeWidth: 1.75 } as const;

type PageIcon = ComponentType<SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }>;

const PAGE_ICONS: Readonly<Record<IconPage, PageIcon>> = {
  daily: Sun,
  agenda: CalendarDays,
  views: ChartColumn,
  areas: FolderOpen,
  budget: PiggyBank,
  knowledge: BookOpen,
  data: Database,
  issues: TriangleAlert,
  changes: History,
  settings: Settings,
};

/** A page's built-in icon, or an area icon (own or overridden) tinted with the area's colour. */
function NodeIconView(props: { readonly icon: NodeIcon; readonly size: number }) {
  const { icon } = props;
  if (icon.kind === "named") return <AreaIcon icon={icon.name} color={icon.color} size={props.size} />;
  const Icon = PAGE_ICONS[icon.page];
  return <Icon {...ICON} size={props.size} />;
}

function Item(props: {
  readonly to: Route;
  readonly label: string;
  readonly icon: ReactNode;
  readonly active: boolean;
  readonly badge?: ReactNode;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={props.active} tooltip={props.label}>
        <a href={href(props.to)} aria-current={props.active ? "page" : undefined} aria-label={props.label}>
          {props.icon}
          <span>{props.label}</span>
        </a>
      </SidebarMenuButton>
      {props.badge}
    </SidebarMenuItem>
  );
}

function Badge(props: { readonly badge: NonNullable<SidebarNode["badge"]> }) {
  return (
    <SidebarMenuBadge
      data-issue-count=""
      aria-label={props.badge.label}
      className={props.badge.error ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}
    >
      {props.badge.count}
    </SidebarMenuBadge>
  );
}

/**
 * A node with children (the Areas list, a promoted area with its tabs, a group). With a route its label opens the
 * page and the chevron shows or hides the children; a group has no page, so its label does both. The branch opens
 * by itself when it holds the current page.
 */
function Branch(props: { readonly node: SidebarNode }) {
  const { node } = props;
  const [open, setOpen] = useState(node.expand || node.active || node.holdsActive);
  useEffect(() => {
    if (node.holdsActive) setOpen(true);
  }, [node.holdsActive]);
  const icon = <NodeIconView icon={node.icon} size={18} />;
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <SidebarMenuItem {...(node.section !== undefined ? { "data-section": node.section } : {})}>
        {node.to !== undefined ? (
          <SidebarMenuButton asChild isActive={node.active} tooltip={node.label}>
            <a href={href(node.to)} aria-current={node.active ? "page" : undefined} aria-label={node.label}>
              {icon}
              <span>{node.label}</span>
            </a>
          </SidebarMenuButton>
        ) : (
          <SidebarMenuButton tooltip={node.label} aria-expanded={open} onClick={() => setOpen(!open)}>
            {icon}
            <span>{node.label}</span>
          </SidebarMenuButton>
        )}
        {node.children.length > 0 && (
          <>
            <CollapsibleTrigger asChild>
              <SidebarMenuAction aria-label={`${open ? "Hide" : "Show"} ${node.label.toLowerCase()}`}>
                <ChevronRight
                  aria-hidden="true"
                  className={cn("transition-transform duration-150", open && "rotate-90")}
                />
              </SidebarMenuAction>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <SidebarMenuSub>
                {node.children.map((child) => (
                  <li key={child.key}>
                    {child.to !== undefined && (
                      <SidebarMenuSubButton
                        href={href(child.to)}
                        isActive={child.active}
                        aria-current={child.active ? "page" : undefined}
                      >
                        <NodeIconView icon={child.icon} size={14} />
                        <span>{child.label}</span>
                      </SidebarMenuSubButton>
                    )}
                  </li>
                ))}
              </SidebarMenuSub>
            </CollapsibleContent>
          </>
        )}
      </SidebarMenuItem>
    </Collapsible>
  );
}

function Section(props: { readonly label: string; readonly nodes: readonly SidebarNode[]; readonly bottom?: boolean }) {
  if (props.nodes.length === 0) return null;
  return (
    <SidebarGroup className={props.bottom ? "mt-auto" : undefined} data-sidebar-section={props.label}>
      <SidebarGroupLabel>{props.label}</SidebarGroupLabel>
      <SidebarMenu>
        {props.nodes.map((node) =>
          node.children.length > 0 || node.to === undefined ? (
            <Branch key={node.key} node={node} />
          ) : (
            <Item
              key={node.key}
              to={node.to}
              label={node.label}
              icon={<NodeIconView icon={node.icon} size={18} />}
              active={node.active}
              badge={node.badge !== undefined ? <Badge badge={node.badge} /> : undefined}
            />
          ),
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function BrainName() {
  const { state } = useVault();
  return (
    <div className="flex min-w-0 items-center gap-2.5 px-1 py-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <img className="size-8 shrink-0" src="./lares.svg" alt="" />
      <span className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-sm font-semibold text-foreground">
          {state.kind === "ready" ? appDisplayName(state.snapshot.manifest) : "Lares"}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {state.kind === "ready" ? state.name : "Brain"} · read only
        </span>
      </span>
    </div>
  );
}

function Navigation(props: { readonly route: Route; readonly hide: () => void }) {
  const { state } = useVault();
  const { hiddenPages } = useSettings();
  const { route } = props;
  const model = useMemo(() => {
    const ready = state.kind === "ready" ? state : null;
    const snapshot = ready?.snapshot ?? null;
    const files = ready?.files ?? new Map();
    const issues = snapshot?.issues ?? [];
    const errors = issues.filter((i) => i.severity === "error").length;
    const ledger = snapshot?.modules.has("finance-ledger") === true;
    return buildSidebar({
      snapshot,
      areas: snapshot === null ? [] : areas(snapshot, files),
      route,
      ledger,
      hiddenPages,
      links: identity(snapshot?.manifest, ledger).links,
      issues: { errors, warnings: issues.length - errors },
      labelOf: (to) => routeLabel(to, { snapshot, files, links: [] }),
    });
  }, [state, route, hiddenPages]);

  return (
    <>
      <SidebarHeader>
        <BrainName />
      </SidebarHeader>
      <SidebarContent>
        <Section label="General" nodes={model.general} />
        <Section label="Workspace" nodes={model.workspace} />
        <Section label="Brain" nodes={model.brain} bottom />
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <Button variant="ghost" size="sm" onClick={props.hide} aria-label="Hide brain">
          <EyeOff />
          <span className="group-data-[collapsible=icon]:hidden">Hide brain</span>
        </Button>
        <SidebarMenu className="flex-row items-center gap-1 group-data-[collapsible=icon]:flex-col">
          <Item
            to={{ view: "settings" }}
            label="Settings"
            icon={<Settings {...ICON} />}
            active={route.view === "settings"}
          />
          <li className="ml-auto group-data-[collapsible=icon]:ml-0">
            <SidebarTrigger />
          </li>
        </SidebarMenu>
      </SidebarFooter>
    </>
  );
}

/** The narrow-window top bar: the menu button and the vault name. */
function MobileBar() {
  const { isMobile } = useSidebar();
  const { state } = useVault();
  if (!isMobile) return null;
  return (
    <div className="sticky top-0 z-10 flex h-12 items-center gap-2 border-b bg-background/95 px-3">
      <SidebarTrigger />
      <span className="truncate text-sm font-semibold">
        {state.kind === "ready" ? appDisplayName(state.snapshot.manifest) : "Lares"}
      </span>
    </div>
  );
}

export function Shell(props: { readonly route: Route; readonly children: ReactNode }) {
  const { sidebarOpen, setSidebarOpen } = useSettings();
  const { state, reload } = useVault();
  const [hidden, setHidden] = useState(false);
  // Hide brain (Cmd/Ctrl+Shift+H) works whatever is open: the cover below replaces the whole tree, so the search
  // dialog, the outline and every sheet unmount with it. Cmd/Ctrl+K belongs to <DashboardSearch />, which exists
  // only while the interface is shown.
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.shiftKey && event.key.toLowerCase() === "h") {
        event.preventDefault();
        forgetSearch();
        setHidden(true);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (hidden)
    return (
      <main className="grid min-h-screen place-items-center">
        <Button onClick={() => setHidden(false)}>Show brain</Button>
      </main>
    );
  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
      <Sidebar label="Main">
        <Navigation
          route={props.route}
          hide={() => {
            forgetSearch();
            setHidden(true);
          }}
        />
      </Sidebar>
      {/* data-route: the route this page renders, so the self-test waits for the page it asked for. */}
      <SidebarInset data-route={href(props.route)}>
        <MobileBar />
        <div className="mx-auto w-full max-w-[1120px] px-4 py-8 sm:px-8 lg:px-10">
          <div className="mb-4 flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
            {state.kind === "ready" && state.stale !== undefined && (
              <span role="alert" className="text-destructive">
                Refresh failed. Showing the last snapshot.
              </span>
            )}
            {state.kind === "ready" && (
              <span>
                Checked {new Date(state.checked).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
            <Button variant="ghost" size="icon-sm" aria-label="Refresh" title="Refresh" onClick={reload}>
              <RefreshCw />
            </Button>
            {state.kind === "ready" && <DashboardSearch />}
          </div>
          {state.kind === "ready" && <PageOutline />}
          <SidebarActionHost route={href(props.route)}>{props.children}</SidebarActionHost>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
