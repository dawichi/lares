/**
 * The shell (spec/ui.md, Layout): a fixed sidebar with its own scroll, and the page beside it.
 * Content sections on top (Agenda, Areas with its areas, Views, Budget); utilities at the bottom
 * (Raw data, Data issues with a count, Changes), then Settings and the collapse button.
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
import { type ReactNode, useEffect, useState } from "react";
import { identity } from "../lib/identity.ts";
import { cn } from "../lib/utils.ts";
import { type Area, areas } from "../lib/vault-model.ts";
import { href, type Route } from "../router.ts";
import { useSettings } from "../settings.tsx";
import { useVault } from "../vault.tsx";
import { AreaIcon } from "./AreaIcon.tsx";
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

/** A section with a submenu (Areas): the label opens the section's page, the chevron shows its pages. */
function Section(props: {
  readonly to: Route;
  readonly label: string;
  readonly icon: ReactNode;
  readonly active: boolean;
  readonly items: readonly {
    readonly key: string;
    readonly label: string;
    readonly to: Route;
    readonly active: boolean;
    readonly icon?: unknown;
    readonly color?: unknown;
  }[];
}) {
  const inside = props.items.some((i) => i.active);
  const [open, setOpen] = useState(props.active || inside);
  useEffect(() => {
    if (inside) setOpen(true);
  }, [inside]);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <SidebarMenuItem data-section={props.label}>
        <SidebarMenuButton asChild isActive={props.active && !inside} tooltip={props.label}>
          <a href={href(props.to)} aria-current={props.active && !inside ? "page" : undefined} aria-label={props.label}>
            {props.icon}
            <span>{props.label}</span>
          </a>
        </SidebarMenuButton>
        {props.items.length > 0 && (
          <>
            <CollapsibleTrigger asChild>
              <SidebarMenuAction aria-label={`${open ? "Hide" : "Show"} ${props.label.toLowerCase()}`}>
                <ChevronRight
                  aria-hidden="true"
                  className={cn("transition-transform duration-150", open && "rotate-90")}
                />
              </SidebarMenuAction>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <SidebarMenuSub>
                {props.items.map((item) => (
                  <li key={item.key}>
                    <SidebarMenuSubButton
                      href={href(item.to)}
                      isActive={item.active}
                      aria-current={item.active ? "page" : undefined}
                    >
                      <AreaIcon icon={item.icon} color={item.color} size={14} />
                      <span>{item.label}</span>
                    </SidebarMenuSubButton>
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

function VaultName() {
  const { state } = useVault();
  return (
    <div className="flex min-w-0 items-center gap-2.5 px-1 py-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <img className="size-8 shrink-0" src="./lares.svg" alt="" />
      <span className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-sm font-semibold text-foreground">
          {state.kind === "ready" ? appDisplayName(state.snapshot.manifest) : "Lares"}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {state.kind === "ready" ? state.name : "Vault"} · read only
        </span>
      </span>
    </div>
  );
}

function Navigation(props: { readonly route: Route; readonly hide: () => void }) {
  const { state } = useVault();
  const { route } = props;
  const ready = state.kind === "ready" ? state : null;
  const areaList: Area[] = ready === null ? [] : areas(ready.snapshot, ready.files);
  const errors = ready?.snapshot.issues.filter((i) => i.severity === "error").length ?? 0;
  const warnings = (ready?.snapshot.issues.length ?? 0) - errors;
  const ledger = ready?.snapshot.modules.has("finance-ledger") === true;
  const { links } = identity(ready?.snapshot.manifest, ledger);
  const noteArea = route.view === "note" ? /^areas\/([^/]+)\//.exec(route.path)?.[1] : undefined;

  return (
    <>
      <SidebarHeader>
        <VaultName />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Vault</SidebarGroupLabel>
          <SidebarMenu>
            {links.length > 0 ? (
              links.map(({ label, to }) => (
                <Item
                  key={href(to)}
                  label={label}
                  to={to}
                  active={href(to) === href(route)}
                  icon={
                    to.view === "agenda" ? (
                      <CalendarDays {...ICON} />
                    ) : to.view === "areas" ? (
                      <FolderOpen {...ICON} />
                    ) : to.view === "daily" ? (
                      <Sun {...ICON} />
                    ) : to.view === "views" ? (
                      <ChartColumn {...ICON} />
                    ) : (
                      <BookOpen {...ICON} />
                    )
                  }
                />
              ))
            ) : (
              <>
                <Item to={{ view: "daily" }} label="Daily" icon={<Sun {...ICON} />} active={route.view === "daily"} />
                <Item
                  to={{ view: "knowledge" }}
                  label="Knowledge"
                  icon={<BookOpen {...ICON} />}
                  active={route.view === "knowledge"}
                />
                <Item
                  to={{ view: "agenda" }}
                  label="Agenda"
                  icon={<CalendarDays {...ICON} />}
                  active={route.view === "agenda"}
                />
                <Section
                  to={{ view: "areas" }}
                  label="Areas"
                  icon={<FolderOpen {...ICON} />}
                  active={route.view === "areas" || route.view === "note"}
                  items={areaList.map((a) => ({
                    key: a.name,
                    label: a.title,
                    to: { view: "areas", area: a.name },
                    active: (route.view === "areas" && route.area === a.name) || noteArea === a.name,
                    icon: a.icon,
                    color: a.color,
                  }))}
                />
                {/* One link to the grid of every view: a list of each view grows too long, and every view is also on
                its area's tab (ADR 0020). */}
                <Item
                  to={{ view: "views" }}
                  label="Views"
                  icon={<ChartColumn {...ICON} />}
                  active={route.view === "views"}
                />
                {/* Built-in module page (ADR 0015 amendment): listed only when finance-ledger is installed. */}
                {ledger && (
                  <Item
                    to={{ view: "budget" }}
                    label="Budget"
                    icon={<PiggyBank {...ICON} />}
                    active={route.view === "budget"}
                  />
                )}
              </>
            )}
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup className="mt-auto">
          <SidebarGroupLabel>Data</SidebarGroupLabel>
          <SidebarMenu>
            <Item to={{ view: "data" }} label="Raw data" icon={<Database {...ICON} />} active={route.view === "data"} />
            <Item
              to={{ view: "issues" }}
              label="Data issues"
              icon={<TriangleAlert {...ICON} />}
              active={route.view === "issues"}
              badge={
                errors + warnings > 0 ? (
                  <SidebarMenuBadge
                    data-issue-count=""
                    aria-label={errors > 0 ? `${errors} ${errors === 1 ? "error" : "errors"}` : `${warnings} warnings`}
                    className={errors > 0 ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}
                  >
                    {errors > 0 ? errors : warnings}
                  </SidebarMenuBadge>
                ) : undefined
              }
            />
            <Item
              to={{ view: "changes" }}
              label="Changes"
              icon={<History {...ICON} />}
              active={route.view === "changes"}
            />
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <Button variant="ghost" size="sm" onClick={props.hide} aria-label="Hide vault">
          <EyeOff />
          <span className="group-data-[collapsible=icon]:hidden">Hide vault</span>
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
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.shiftKey && event.key.toLowerCase() === "h") {
        event.preventDefault();
        setHidden(true);
      }
      if (!hidden && event.key.toLowerCase() === "k") {
        event.preventDefault();
        window.location.hash = href({ view: "knowledge" });
        document.getElementById("knowledge-search")?.focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [hidden]);
  if (hidden)
    return (
      <main className="grid min-h-screen place-items-center">
        <Button onClick={() => setHidden(false)}>Show vault</Button>
      </main>
    );
  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
      <Sidebar label="Main">
        <Navigation route={props.route} hide={() => setHidden(true)} />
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
            <Button variant="ghost" size="icon-sm" aria-label="Refresh vault" title="Refresh vault" onClick={reload}>
              <RefreshCw />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                window.location.hash = href({ view: "knowledge" });
                document.getElementById("knowledge-search")?.focus();
              }}
            >
              Search <kbd className="text-xs text-muted-foreground">⌘ / Ctrl K</kbd>
            </Button>
          </div>
          {props.children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
