/**
 * shadcn/ui Sidebar (MIT), trimmed to what the dashboard uses and adapted:
 * - the panel is `position: fixed` with its own scroll, so it never scrolls away with the page;
 * - collapsed to icons, it keeps every label as a tooltip and an aria-label;
 * - the open state is a dashboard setting (passed in), not a cookie;
 * - under 768 px it becomes a sheet (Radix Dialog) opened from the page's top bar.
 * Width variables are set through React's `style` prop, which writes the CSSOM and is allowed by the CSP.
 */
import { Slot } from "@radix-ui/react-slot";
import PanelLeft from "lucide-react/icons/panel-left";
import {
  type ComponentProps,
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useScrollFade } from "../../lib/use-scroll-fade.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "./button.tsx";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip.tsx";

const WIDTH = "15rem";
const WIDTH_ICON = "3.25rem";
const WIDTH_MOBILE = "17rem";
const MOBILE = "(max-width: 767px)";

interface SidebarContextValue {
  readonly state: "expanded" | "collapsed";
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly openMobile: boolean;
  readonly setOpenMobile: (open: boolean) => void;
  readonly isMobile: boolean;
  readonly toggleSidebar: () => void;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const context = useContext(SidebarContext);
  if (context === null) throw new Error("useSidebar must be used within a SidebarProvider.");
  return context;
}

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => window.matchMedia(MOBILE).matches);
  useEffect(() => {
    const query = window.matchMedia(MOBILE);
    const onChange = () => setMobile(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return mobile;
}

export function SidebarProvider(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = useState(false);
  const { open, onOpenChange } = props;
  const toggleSidebar = useCallback(() => {
    if (isMobile) setOpenMobile((o) => !o);
    else onOpenChange(!open);
  }, [isMobile, open, onOpenChange]);

  // Cmd/Ctrl+B toggles the sidebar, as in shadcn/ui.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "b" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  const value = useMemo<SidebarContextValue>(
    () => ({
      state: open ? "expanded" : "collapsed",
      open,
      setOpen: onOpenChange,
      openMobile,
      setOpenMobile,
      isMobile,
      toggleSidebar,
    }),
    [open, onOpenChange, openMobile, isMobile, toggleSidebar],
  );
  return (
    <SidebarContext.Provider value={value}>
      <div
        style={{ "--sidebar-width": WIDTH, "--sidebar-width-icon": WIDTH_ICON } as CSSProperties}
        className="flex min-h-svh w-full"
      >
        {props.children}
      </div>
    </SidebarContext.Provider>
  );
}

/**
 * Whether a click inside the navigation goes to a page. On a narrow window the navigation is a panel over the page,
 * so choosing a page must close it; a button that only shows or hides a group's pages keeps it open.
 */
export function opensPage(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null;
  return typeof element?.closest === "function" && element.closest("a[href]") !== null;
}

export function Sidebar(props: { readonly label: string; readonly children: ReactNode }) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar();
  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile}>
        <SheetContent
          style={{ "--sidebar-width": WIDTH_MOBILE } as CSSProperties}
          className="w-(--sidebar-width) border-r bg-sidebar text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">The dashboard's sections.</SheetDescription>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegated from the links inside, and a link's keyboard activation is a click too */}
          <nav
            aria-label={props.label}
            data-sidebar=""
            className="flex h-full w-full flex-col"
            onClick={(event) => {
              if (opensPage(event.target)) setOpenMobile(false);
            }}
          >
            {props.children}
          </nav>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <div
      className="group peer text-sidebar-foreground"
      data-state={state}
      data-collapsible={state === "collapsed" ? "icon" : ""}
    >
      {/* Reserves the sidebar's width in the page flow; the panel itself is fixed. */}
      <div className="sidebar-width relative w-(--sidebar-width) shrink-0 group-data-[collapsible=icon]:w-(--sidebar-width-icon)" />
      <div className="sidebar-width fixed inset-y-0 left-0 z-20 flex h-svh w-(--sidebar-width) border-r border-sidebar-border bg-sidebar group-data-[collapsible=icon]:w-(--sidebar-width-icon)">
        <nav aria-label={props.label} data-sidebar="" className="flex h-full w-full min-w-0 flex-col">
          {props.children}
        </nav>
      </div>
    </div>
  );
}

export function SidebarTrigger({ className, ...props }: ComponentProps<typeof Button>) {
  const { toggleSidebar, open, isMobile } = useSidebar();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={isMobile ? "Open navigation" : open ? "Collapse the sidebar" : "Expand the sidebar"}
      aria-expanded={isMobile ? undefined : open}
      className={cn("text-muted-foreground hover:text-foreground", className)}
      onClick={toggleSidebar}
      {...props}
    >
      <PanelLeft aria-hidden="true" size={16} strokeWidth={1.75} />
    </Button>
  );
}

export function SidebarInset({ className, ...props }: ComponentProps<"main">) {
  return <main className={cn("relative flex min-h-svh min-w-0 flex-1 flex-col bg-background", className)} {...props} />;
}

export function SidebarHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-2 p-2", className)} {...props} />;
}

export function SidebarFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-2 p-2", className)} {...props} />;
}

export function SidebarContent({ className, ref, ...props }: ComponentProps<"div">) {
  // The list scrolls under a soft fade on whichever edge has more content (styles.css, scroll fades).
  const fade = useScrollFade<HTMLDivElement>("y", ref);
  return (
    <div
      ref={fade}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto group-data-[collapsible=icon]:overflow-y-auto",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarSeparator({ className, ...props }: ComponentProps<"hr">) {
  return <hr className={cn("mx-3 border-sidebar-border", className)} {...props} />;
}

export function SidebarGroup({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("relative flex w-full min-w-0 flex-col px-2 py-1.5", className)} {...props} />;
}

export function SidebarGroupLabel({ className, ...props }: ComponentProps<"h2">) {
  return (
    <h2
      className={cn(
        "flex h-7 shrink-0 items-center px-2 font-mono text-[0.6875rem] font-medium tracking-[0.08em] text-muted-foreground uppercase group-data-[collapsible=icon]:sr-only",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenu({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn("flex w-full min-w-0 flex-col gap-0.5 group-data-[collapsible=icon]:items-center", className)}
      {...props}
    />
  );
}

export function SidebarMenuItem({ className, ...props }: ComponentProps<"li">) {
  return <li className={cn("group/menu-item relative", className)} {...props} />;
}

const menuButton =
  "transition-quick peer/menu-button flex h-8 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 data-[active=true]:bg-card data-[active=true]:font-medium data-[active=true]:text-foreground data-[active=true]:shadow-xs data-[active=true]:ring-1 data-[active=true]:ring-border group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:[&>span:last-child]:hidden [&>span:last-child]:truncate [&>svg]:size-[18px] [&>svg]:shrink-0";

export function SidebarMenuButton({
  asChild = false,
  isActive = false,
  tooltip,
  className,
  ...props
}: ComponentProps<"button"> & { asChild?: boolean; isActive?: boolean; tooltip?: string }) {
  const Comp = asChild ? Slot : "button";
  const { state, isMobile } = useSidebar();
  const button = <Comp data-active={isActive} className={cn(menuButton, className)} {...props} />;
  if (tooltip === undefined || state !== "collapsed" || isMobile) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right" align="center">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

export function SidebarMenuAction({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "transition-quick absolute top-1 right-1 flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground group-data-[collapsible=icon]:hidden [&>svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenuBadge({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "tabular pointer-events-none absolute top-1.5 right-1.5 flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs font-medium select-none group-data-[collapsible=icon]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenuSub({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "mx-3.5 flex min-w-0 flex-col gap-0.5 border-l border-sidebar-border py-0.5 pl-2.5 group-data-[collapsible=icon]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenuSubButton({
  isActive = false,
  className,
  ...props
}: ComponentProps<"a"> & { isActive?: boolean }) {
  return (
    <a
      data-active={isActive}
      className={cn(
        "transition-quick flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-[0.8125rem] text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[active=true]:bg-card data-[active=true]:font-medium data-[active=true]:text-foreground data-[active=true]:shadow-xs data-[active=true]:ring-1 data-[active=true]:ring-border [&>span:last-child]:truncate",
        className,
      )}
      {...props}
    />
  );
}
