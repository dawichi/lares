/**
 * Page actions: pin a page, promote it, put it in a group, customize the sidebar, or compose an area tab. Each one
 * opens the same kind of dialog as the customization prompts (PromptDialog): the owner describes what they want,
 * sees the full prompt for their own agent and copies it. Nothing is sent anywhere and the dashboard writes nothing
 * to the Brain. The prompt text is built in lib/sidebar-prompts.ts.
 *
 * `route` is a page route without the leading `#/` (for example `views/spend-by-month`); a route the action doesn't
 * apply to (an unusable one, or an area-less page for `compose`) renders nothing. As a button, the dialog lives
 * beside it. As a dropdown item (`menu`), the menu's content unmounts as soon as the item is chosen, which would take
 * a dialog inside it along: so the dialog belongs to <SidebarActionHost>, which wraps the page inside the shell. It
 * opens the dialog after the menu has closed and gone, and it is dropped with the page it was opened on: navigating
 * or hiding the brain closes it, and nothing is left behind.
 */
import ArrowUpToLine from "lucide-react/icons/arrow-up-to-line";
import FolderPlus from "lucide-react/icons/folder-plus";
import LayoutTemplate from "lucide-react/icons/layout-template";
import PanelLeft from "lucide-react/icons/panel-left";
import Pin from "lucide-react/icons/pin";
import type { ComponentType, SVGProps } from "react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  type SidebarActionKind,
  sanitizeRoute,
  sidebarActionApplies,
  sidebarActionPlaceholder,
  sidebarActionPrompt,
  sidebarActionTitle,
} from "../lib/sidebar-prompts.ts";
import { TextPromptDialog, type TextPromptSpec } from "./TextPromptDialog.tsx";
import { Button } from "./ui/button.tsx";
import { DropdownMenuItem } from "./ui/dropdown-menu.tsx";

type Icon = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string }>;

const ICONS: Readonly<Record<SidebarActionKind, Icon>> = {
  pin: Pin,
  promote: ArrowUpToLine,
  group: FolderPlus,
  compose: LayoutTemplate,
  customize: PanelLeft,
};

const TEXT: Readonly<Record<SidebarActionKind, string>> = {
  pin: "Pin to sidebar",
  promote: "Promote in sidebar",
  group: "Add to a sidebar group",
  compose: "Compose this tab",
  customize: "Customize sidebar",
};

/** Actions that read as a word next to other buttons; the others are small icon buttons. */
const WITH_TEXT: ReadonlySet<SidebarActionKind> = new Set<SidebarActionKind>(["compose", "customize"]);

type OpenPrompt = (spec: TextPromptSpec) => void;

/** Re-exported: the dialog lives in TextPromptDialog.tsx, shared with PromptDialog. */
export { TextPromptDialog, type TextPromptSpec };

const HostContext = createContext<OpenPrompt | null>(null);

/**
 * Owns the dialog of every `menu` action under it. Mount it once, around the page, inside the visible shell: it is
 * not part of any menu, so choosing an item doesn't take the dialog down with the menu, and it is part of the shell's
 * tree, so hiding the brain unmounts it with everything else. `route` is the page being shown: when it changes, a
 * dialog that is open or about to open is dropped instead of appearing on another page.
 */
export function SidebarActionHost(props: { readonly route: string; readonly children: ReactNode }) {
  const [shown, setShown] = useState<{ readonly id: number; readonly spec: TextPromptSpec } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const ids = useRef(0);

  // The cleanup runs when the route changes and when the host unmounts: both drop a pending or open dialog.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `props.route` is the trigger, not a value the effect reads.
  useEffect(() => {
    return () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      setShown(null);
    };
  }, [props.route]);

  const open = useCallback<OpenPrompt>((spec) => {
    window.clearTimeout(timer.current);
    // After the menu has unmounted and given the focus back, so the dialog keeps it and returns it on close.
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      ids.current += 1;
      setShown({ id: ids.current, spec });
    }, 0);
  }, []);

  return (
    <HostContext.Provider value={open}>
      {props.children}
      {shown !== null && (
        <TextPromptDialog
          key={shown.id}
          {...shown.spec}
          open
          onOpenChange={(next) => {
            if (!next) setShown(null);
          }}
        />
      )}
    </HostContext.Provider>
  );
}

export function SidebarAction(props: {
  /** The page's route without `#/`, such as `views/spend-by-month`. Anything else renders nothing. */
  readonly route: string;
  /** The page's name as the dashboard shows it. */
  readonly label: string;
  readonly action: SidebarActionKind;
  /** True inside a dropdown menu: renders an item whose dialog survives the menu closing (needs <SidebarActionHost>). */
  readonly menu?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const openFromMenu = useContext(HostContext);
  const route = sanitizeRoute(props.route);
  if (route === null || !sidebarActionApplies(props.action, route)) return null;
  const Icon = ICONS[props.action];
  const spec: TextPromptSpec = {
    title: sidebarActionTitle(props.action),
    placeholder: sidebarActionPlaceholder(props.action),
    build: (want) => sidebarActionPrompt({ action: props.action, route, label: props.label }, want)?.text ?? "",
  };

  if (props.menu === true) {
    // Without a host there is nowhere for the dialog to live: show nothing rather than an item that does nothing.
    if (openFromMenu === null) return null;
    return (
      <DropdownMenuItem data-sidebar-action={props.action} onSelect={() => openFromMenu(spec)}>
        <Icon aria-hidden="true" />
        {TEXT[props.action]}
      </DropdownMenuItem>
    );
  }

  const named = WITH_TEXT.has(props.action);
  const accessibleName = `${TEXT[props.action]}: ${props.label.replace(/\s+/g, " ").trim().slice(0, 64) || route}`;
  const content: ReactNode = (
    <>
      <Icon aria-hidden="true" size={named ? 16 : 14} strokeWidth={1.75} />
      {named && TEXT[props.action]}
    </>
  );
  return (
    <span data-sidebar-action={props.action}>
      <Button
        type="button"
        variant={named ? "outline" : "ghost"}
        size={named ? "default" : "icon-sm"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={named ? undefined : accessibleName}
        title={named ? undefined : TEXT[props.action]}
        onClick={() => setOpen(true)}
      >
        {content}
      </Button>
      <TextPromptDialog {...spec} open={open} onOpenChange={setOpen} />
    </span>
  );
}
