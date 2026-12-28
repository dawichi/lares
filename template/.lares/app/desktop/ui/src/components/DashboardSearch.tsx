/**
 * Global search and find on this page (docs/operations/dashboard-search.md). Mounted once by the shell, in its
 * toolbar, while the brain is shown: it draws the Search button, and the search and find bar open over the page.
 *
 * - Cmd/Ctrl K, the Search button or `openDashboardSearch()` opens a floating search over any page:
 *   places first (pages, areas and their tabs, views), then notes and records from the privacy-filtered Knowledge
 *   index, then one link to every Knowledge result that carries the query over. Radix Dialog gives the focus trap and
 *   Escape; the list is a combobox with a listbox, so a screen reader reads the choice as the arrows move.
 * - Cmd/Ctrl F belongs to the page when it has a search box of its own (`#views-search`, `#knowledge-search`,
 *   `[data-page-search]`): that box takes the focus. Otherwise the desktop app, whose webview has no find bar, shows
 *   a find bar; a browser keeps its own. "Find on this page" in the search opens the bar anywhere.
 * - The page is never edited: matches are `Range`s drawn with `::highlight()`, and the only attribute written to the
 *   page is `tabindex="-1"` on the heading that takes the focus after a navigation.
 */
import * as DialogPrimitive from "@radix-ui/react-dialog";
import ArrowRight from "lucide-react/icons/arrow-right";
import BookOpen from "lucide-react/icons/book-open";
import CalendarDays from "lucide-react/icons/calendar-days";
import ChartColumn from "lucide-react/icons/chart-column";
import ChevronDown from "lucide-react/icons/chevron-down";
import ChevronUp from "lucide-react/icons/chevron-up";
import Database from "lucide-react/icons/database";
import FileText from "lucide-react/icons/file-text";
import FolderOpen from "lucide-react/icons/folder-open";
import History from "lucide-react/icons/history";
import PiggyBank from "lucide-react/icons/piggy-bank";
import SearchIcon from "lucide-react/icons/search";
import Settings from "lucide-react/icons/settings";
import Sun from "lucide-react/icons/sun";
import TextSearch from "lucide-react/icons/text-search";
import TriangleAlert from "lucide-react/icons/triangle-alert";
import X from "lucide-react/icons/x";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  type Destination,
  destinations,
  knowledgeEntries,
  knowledgeResults,
  matchDestinations,
  suggestedDestinations,
} from "../lib/dashboard-search.ts";
import { identity } from "../lib/identity.ts";
import { hitDescriber } from "../lib/knowledge-link.ts";
import { carryKnowledgeSearch, rememberKnowledgeSearch } from "../lib/knowledge-memory.ts";
import { fold, searchTerms } from "../lib/knowledge-model.ts";
import { isDesktopOrigin } from "../lib/origin.ts";
import { matchSummary, scanPage, stepIndex } from "../lib/page-find.ts";
import { pageFocus } from "../lib/page-focus.ts";
import { addressedPage, href, type Route } from "../router.ts";
import { useVault, type VaultState } from "../vault.tsx";
import { AreaIcon } from "./AreaIcon.tsx";
import { Button } from "./ui/button.tsx";
import "./dashboard-search.css";

type Ready = Extract<VaultState, { kind: "ready" }>;

const OPEN_EVENT = "lares:open-search";
/** Marks what the finder must not read and the observer must not react to: its own bar and the search box. */
const SKIP = '[data-find-skip], [role="tooltip"]';
const MODAL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';
const PAGE_SEARCH = "#views-search, #knowledge-search, [data-page-search]";
const HIGHLIGHT_ALL = "lares-find";
const HIGHLIGHT_CURRENT = "lares-find-current";
const MAX_MATCHES = 1000;
const KNOWLEDGE_SHOWN = 8;
const ICON = { "aria-hidden": true, strokeWidth: 1.75, size: 16, className: "lares-search-icon" } as const;

/** The shell's Search button calls this: the same as Cmd/Ctrl K. */
export function openDashboardSearch(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** The last thing found, kept for the session like a browser's find bar does. */
let lastFind = "";

export function forgetSearch() {
  lastFind = "";
  rememberKnowledgeSearch({ query: "", kind: "all", folder: "" });
}

/** The element that had the focus, unless it is the search itself. */
function currentFocus(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body && active.closest(SKIP) === null ? active : null;
}

/** A dialog or sheet of the page that is open: leave its keyboard handling and focus trap alone. */
function pageModal(): Element | null {
  const all = [...document.querySelectorAll(MODAL)].filter((m) => m.closest(SKIP) === null);
  return all.at(-1) ?? null;
}

function pageRoot(): Element {
  return pageModal() ?? document.querySelector("[data-route]") ?? document.body;
}

/** The page's own search box, when it has one that is shown. */
function pageSearch(): HTMLInputElement | null {
  for (const field of pageRoot().querySelectorAll<HTMLInputElement>(PAGE_SEARCH)) {
    if (!field.disabled && field.closest(SKIP) === null && field.getClientRects().length > 0) return field;
  }
  return null;
}

/**
 * After a navigation the focus goes to the new page's heading, but only while nothing else holds it: by the time the
 * search has closed and the new page is shown, the search again, the find bar, a dialog or any other control may
 * have been opened and focused (outside the page too), and the heading must not take it from them. The handoff runs
 * once the layer has closed and the page the address names is committed (lib/page-focus.ts), never on an animation
 * frame: a window that paints no frames still gets it, and nothing stays queued to run over a later focus.
 */
const handoff = pageFocus({
  shownRoute: () => document.querySelector<HTMLElement>("[data-route]")?.dataset["route"] ?? null,
  wantedRoute: addressedPage,
  focus: () => {
    const root = document.querySelector<HTMLElement>("[data-route]");
    if (root === null) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement) return;
    if (document.querySelector(".lares-search, .lares-find") !== null || pageModal() !== null) return;
    const target = root.querySelector<HTMLElement>("h1") ?? root;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  },
});

function focusPage(): void {
  handoff.request();
}

/** Drops a waiting `focusPage`: a layer that takes the focus itself (the search, the find bar) must not lose it to it. */
function cancelPageFocus(): void {
  handoff.cancel();
}

/** The shell committed a page (Shell.tsx): a handoff waiting for it runs now. */
export function pageShown(): void {
  handoff.shown();
}

function PageIcon({ view }: { readonly view: Route["view"] }) {
  switch (view) {
    case "daily":
      return <Sun {...ICON} />;
    case "knowledge":
      return <BookOpen {...ICON} />;
    case "agenda":
      return <CalendarDays {...ICON} />;
    case "areas":
    case "groups":
    case "note":
      return <FolderOpen {...ICON} />;
    case "views":
      return <ChartColumn {...ICON} />;
    case "budget":
      return <PiggyBank {...ICON} />;
    case "data":
      return <Database {...ICON} />;
    case "issues":
      return <TriangleAlert {...ICON} />;
    case "changes":
      return <History {...ICON} />;
    case "settings":
      return <Settings {...ICON} />;
  }
}

function DestinationIcon({ item }: { readonly item: Destination }) {
  if (item.kind === "view") return <ChartColumn {...ICON} />;
  if (item.area !== undefined) {
    return (
      <>
        <AreaIcon icon={item.area.icon} color={item.area.color} size={16} className="lares-search-icon" />
        {areaHasIcon(item.area.icon) ? null : <FolderOpen {...ICON} />}
      </>
    );
  }
  return <PageIcon view={item.to.view} />;
}

/** AreaIcon draws nothing for an unknown icon: this is how the row knows to draw the plain folder instead. */
function areaHasIcon(icon: unknown): boolean {
  return typeof icon === "string" && icon !== "";
}

interface Item {
  readonly key: string;
  readonly section: string;
  readonly title: string;
  readonly detail: string;
  readonly excerpt?: string;
  readonly icon: ReactNode;
  readonly choose: () => void;
}

const SECTION: Record<Destination["kind"], string> = {
  page: "Pages",
  group: "Groups",
  area: "Areas",
  tab: "Areas",
  view: "Views",
};

function Palette(props: {
  readonly state: Ready;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly go: (to: string) => void;
  readonly find: () => void;
}) {
  const { state, go, find } = props;
  const { snapshot, files } = state;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const text = useDeferredValue(query.trim());
  const id = useId();
  const listId = `${id}-list`;

  const places = useMemo(() => {
    const ledger = snapshot.modules.has("finance-ledger");
    return destinations(snapshot, files, identity(snapshot.manifest, ledger).links, ledger);
  }, [snapshot, files]);
  const describe = useMemo(() => hitDescriber(snapshot), [snapshot]);

  const items = useMemo(() => {
    const list: Item[] = [];
    const matched = text === "" ? suggestedDestinations(places) : matchDestinations(places, text);
    for (const item of matched) {
      list.push({
        key: item.key,
        section: SECTION[item.kind],
        title: item.label,
        detail: item.detail,
        icon: <DestinationIcon item={item} />,
        choose: () => go(href(item.to)),
      });
    }
    if (text !== "") {
      const { shown, total } = knowledgeResults(knowledgeEntries(snapshot, files), text, KNOWLEDGE_SHOWN);
      for (const hit of shown) {
        const link = describe(hit);
        list.push({
          section: "Notes and records",
          key: hit.key,
          title: link.title,
          detail: link.context,
          excerpt: hit.excerpt,
          icon: hit.kind === "note" ? <FileText {...ICON} /> : <Database {...ICON} />,
          choose: () => go(link.to),
        });
      }
      if (total > 0) {
        list.push({
          section: "Notes and records",
          key: "all-results",
          title: `See all ${total.toLocaleString("en")} ${total === 1 ? "result" : "results"} in Knowledge`,
          detail: "Knowledge",
          icon: <ArrowRight {...ICON} />,
          choose: () => {
            carryKnowledgeSearch(text);
            go(href({ view: "knowledge" }));
          },
        });
      }
    }
    const words = fold("find on this page search text");
    if (text === "" || searchTerms(text).every((term) => words.includes(term))) {
      list.push({
        key: "find",
        section: "On this page",
        title: "Find on this page",
        detail: "Cmd/Ctrl F",
        icon: <TextSearch {...ICON} />,
        choose: find,
      });
    }
    return list;
  }, [text, places, snapshot, files, describe, go, find]);

  const current = Math.min(active, Math.max(0, items.length - 1));
  const optionId = (index: number) => `${id}-option-${index}`;

  useEffect(() => {
    document.getElementById(`${id}-option-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [id, current]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length > 0) setActive((current + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
    } else if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      if (query.trim() === text) items[current]?.choose();
    }
  };

  // Items are in section order already; each section is one labelled group.
  const groups: { section: string; entries: { item: Item; index: number }[] }[] = [];
  items.forEach((item, index) => {
    const last = groups.at(-1);
    if (last?.section === item.section) last.entries.push({ item, index });
    else groups.push({ section: item.section, entries: [{ item, index }] });
  });
  return (
    <>
      <DialogPrimitive.Title className="lares-search-sr">Search your brain</DialogPrimitive.Title>
      <DialogPrimitive.Description className="lares-search-sr">
        Find pages, areas, views, notes and records. Use the up and down arrow keys to choose and Enter to open.
      </DialogPrimitive.Description>
      <div className="lares-search-field">
        <SearchIcon aria-hidden="true" size={18} strokeWidth={1.75} />
        <input
          ref={props.inputRef}
          className="lares-search-input"
          type="text"
          role="combobox"
          aria-label="Search your brain"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={items.length > 0 ? optionId(current) : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Search pages, areas, views and notes…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div id={listId} role="listbox" aria-label="Results" className="lares-search-list">
        {groups.map((group) => (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form group; this is a labelled group of listbox options
          <div key={group.section} role="group" aria-labelledby={`${id}-${group.section}`}>
            <div id={`${id}-${group.section}`} role="presentation" className="lares-search-heading">
              {group.section}
            </div>
            {group.entries.map(({ item, index }) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the keys belong to the combobox input (arrows, Enter)
              <div
                key={item.key}
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === current}
                className="lares-search-option"
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => index !== current && setActive(index)}
                onClick={item.choose}
              >
                {item.icon}
                <span className="lares-search-text">
                  <span className="lares-search-title">{item.title}</span>
                  {item.excerpt !== undefined && item.excerpt !== "" && (
                    <span className="lares-search-excerpt">{item.excerpt}</span>
                  )}
                </span>
                <span className="lares-search-detail">{item.detail}</span>
              </div>
            ))}
          </div>
        ))}
        {items.length === 0 && <p className="lares-search-empty">Nothing found for “{text}”. Try fewer words.</p>}
      </div>
      <p role="status" className="lares-search-sr">
        {items.length === 0 ? "No results" : `${items.length} ${items.length === 1 ? "result" : "results"}`}
      </p>
      <div className="lares-search-footer" aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> choose
        </span>
        <span>
          <kbd>Enter</kbd> open
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
        <span>Private notes and raw sources are left out.</span>
      </div>
    </>
  );
}

function highlights(): { set(name: string, value: unknown): void; delete(name: string): void } | null {
  const registry = (globalThis.CSS as unknown as { highlights?: unknown } | undefined)?.highlights;
  return typeof registry === "object" &&
    registry !== null &&
    typeof (globalThis as { Highlight?: unknown }).Highlight === "function"
    ? (registry as { set(name: string, value: unknown): void; delete(name: string): void })
    : null;
}

/** Draws the matches, the current one stronger, and scrolls to it when asked. Reads the page, never writes it. */
function paint(list: readonly Range[], current: number, reveal: boolean): void {
  const registry = highlights();
  const range = list[current];
  if (registry !== null) {
    const Highlight = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
    registry.set(HIGHLIGHT_ALL, new Highlight(...list.filter((_, index) => index !== current)));
    registry.set(HIGHLIGHT_CURRENT, new Highlight(...(range === undefined ? [] : [range])));
  } else if (range !== undefined) {
    // Without the highlight API the current match is the selection.
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  if (reveal) range?.startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
}

function clearPaint(): void {
  const registry = highlights();
  registry?.delete(HIGHLIGHT_ALL);
  registry?.delete(HIGHLIGHT_CURRENT);
}

/** The first match from the top of the screen down, so a new search starts where the reader is looking. */
function firstInView(list: readonly Range[]): number {
  const index = list.findIndex((range) => range.getBoundingClientRect().top >= 0);
  return Math.max(index, 0);
}

function FindBar(props: { readonly focusTick: number; readonly close: () => void }) {
  const [query, setQuery] = useState(lastFind);
  const [found, setFound] = useState({ count: 0, index: -1, truncated: false });
  const ranges = useRef<Range[]>([]);
  const index = useRef(-1);
  const input = useRef<HTMLInputElement>(null);

  const scan = useCallback(
    (restart: boolean) => {
      const scanned = scanPage(pageRoot(), query, MAX_MATCHES);
      ranges.current = scanned.ranges;
      const next =
        scanned.ranges.length === 0
          ? -1
          : restart
            ? firstInView(scanned.ranges)
            : Math.min(Math.max(index.current, 0), scanned.ranges.length - 1);
      index.current = next;
      setFound({ count: scanned.ranges.length, index: next, truncated: scanned.truncated });
      paint(scanned.ranges, next, restart);
    },
    [query],
  );

  // A new query starts again from what is on screen.
  useEffect(() => {
    lastFind = query;
    scan(true);
  }, [query, scan]);

  // The page changes under the bar (a view loads, a filter changes, another page opens): look again, staying on the
  // same match number. The bar's own changes are not the page's.
  useEffect(() => {
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => scan(false), 150);
    };
    const observer = new MutationObserver((records) => {
      if (
        records.some((record) => {
          const element = record.target instanceof Element ? record.target : record.target.parentElement;
          return element?.closest(SKIP) == null;
        })
      )
        later();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener("hashchange", later);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("hashchange", later);
    };
  }, [scan]);

  useEffect(() => clearPaint, []);

  // Cmd/Ctrl F again returns here and selects the text, like a browser's find bar.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tick is the trigger
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [props.focusTick]);

  const move = (direction: 1 | -1) => {
    const next = stepIndex(index.current, ranges.current.length, direction);
    if (next < 0) return;
    index.current = next;
    setFound((previous) => ({ ...previous, index: next }));
    paint(ranges.current, next, true);
  };

  const summary = matchSummary(query, found.index, found.count, found.truncated);
  return createPortal(
    <search aria-label="Find on this page" className="lares-find" data-find-skip="">
      <input
        ref={input}
        className="lares-find-input"
        type="text"
        aria-label="Find on this page"
        autoComplete="off"
        spellCheck={false}
        placeholder="Find on this page"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "g")) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            props.close();
          }
        }}
      />
      <span role="status" className="lares-find-count" data-empty={query.trim() !== "" && found.count === 0}>
        {summary}
      </span>
      <button
        type="button"
        className="lares-find-button"
        aria-label="Previous match"
        title="Previous match (Shift Enter)"
        disabled={found.count === 0}
        onClick={() => move(-1)}
      >
        <ChevronUp aria-hidden="true" size={16} />
      </button>
      <button
        type="button"
        className="lares-find-button"
        aria-label="Next match"
        title="Next match (Enter)"
        disabled={found.count === 0}
        onClick={() => move(1)}
      >
        <ChevronDown aria-hidden="true" size={16} />
      </button>
      <button
        type="button"
        className="lares-find-button"
        aria-label="Close find"
        title="Close (Esc)"
        onClick={props.close}
      >
        <X aria-hidden="true" size={16} />
      </button>
    </search>,
    document.body,
  );
}

function Search({ state }: { readonly state: Ready }) {
  const [open, setOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const leaving = useRef<"focus" | "navigate" | "find">("focus");
  const paletteInput = useRef<HTMLInputElement | null>(null);
  const pageAfterFind = useRef(false);
  const live = useRef({ open, finding });
  live.current = { open, finding };

  const openPalette = useCallback(() => {
    // The shell shows no page while the Brain is hidden.
    if (document.querySelector("[data-route]") === null) return;
    cancelPageFocus();
    opener.current = currentFocus() ?? opener.current;
    leaving.current = "focus";
    setOpen(true);
  }, []);

  const startFind = useCallback(() => {
    if (live.current.finding) setFocusTick((n) => n + 1);
    else {
      cancelPageFocus();
      opener.current = currentFocus() ?? opener.current;
      setFinding(true);
    }
  }, []);

  const closeFind = useCallback(() => {
    setFinding(false);
    const target = opener.current;
    if (target?.isConnected === true) target.focus({ preventScroll: true });
    else pageAfterFind.current = true;
  }, []);

  // The bar is gone from the page once this runs: the handoff's guards would still see it (and its focused field) in
  // closeFind itself.
  useEffect(() => {
    if (finding || !pageAfterFind.current) return;
    pageAfterFind.current = false;
    focusPage();
  }, [finding]);

  const go = useCallback((to: string) => {
    leaving.current = "navigate";
    setOpen(false);
    if (window.location.hash !== to) window.location.hash = to;
  }, []);

  const findFromPalette = useCallback(() => {
    leaving.current = "find";
    setOpen(false);
  }, []);

  useEffect(() => {
    const open = () => openPalette();
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, [openPalette]);

  useEffect(() => {
    // Capture phase: this is the first to see the key, so the page and the shell never act on it too.
    function onKey(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && key === "h") {
        // The shell hides the Brain; nothing of it stays on screen, and the next page starts clean.
        setOpen(false);
        setFinding(false);
        return;
      }
      if (event.shiftKey) return;
      if (key === "k") {
        if (document.querySelector("[data-route]") === null) return;
        if (!live.current.open && pageModal() !== null) return;
        event.preventDefault();
        event.stopPropagation();
        if (live.current.open) {
          leaving.current = "focus";
          setOpen(false);
        } else openPalette();
      } else if (key === "f") {
        if (document.querySelector("[data-route]") === null) return;
        if (live.current.open) {
          event.preventDefault();
          paletteInput.current?.select();
          return;
        }
        if (pageModal() !== null) return;
        const field = pageSearch();
        if (field !== null && document.activeElement !== field) {
          event.preventDefault();
          event.stopPropagation();
          field.focus();
          field.select();
        } else if (isDesktopOrigin(window.location)) {
          event.preventDefault();
          event.stopPropagation();
          startFind();
        }
        // In a browser, with no page search or with it already focused, the browser's own find opens.
      }
    }
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [openPalette, startFind]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={openPalette}
      >
        Search <kbd className="text-xs text-muted-foreground">⌘ / Ctrl K</kbd>
      </Button>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="lares-search-overlay" data-find-skip="" />
          <DialogPrimitive.Content
            className="lares-search"
            data-find-skip=""
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              paletteInput.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const how = leaving.current;
              leaving.current = "focus";
              if (how === "find") {
                setFinding(true);
                setFocusTick((n) => n + 1);
              } else if (how === "navigate") focusPage();
              else if (opener.current?.isConnected === true) opener.current.focus({ preventScroll: true });
              else focusPage();
            }}
          >
            <Palette state={state} inputRef={paletteInput} go={go} find={findFromPalette} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      {finding && <FindBar focusTick={focusTick} close={closeFind} />}
    </>
  );
}

export function DashboardSearch() {
  const { state } = useVault();
  return state.kind === "ready" ? <Search state={state} /> : null;
}
