/**
 * The page outline (spec/ui.md, Layout): on a long page, a thin column of lines on the right edge, one per block
 * (headings, a view's title, a group of stats, any element a composition marks with `data-page-block="Label"`).
 * The current block's line is marked; hovering the column or focusing it with the keyboard opens the labels;
 * clicking a line scrolls to the block. Where the column would crowd the page (narrow windows, touch), the same
 * list is a small menu button at the bottom right instead. Mounted once by the shell; it takes no props and
 * reads the page itself, so a view only has to render real headings (or mark a block) to appear in it.
 *
 * Cost: the page is scanned after a change to the page's own content (one debounced pass; the column's own
 * changes, charts and table rows don't trigger it), and the current line is found with one read per frame
 * while scrolling. Nothing is measured while the page is still.
 */
import TableOfContents from "lucide-react/icons/table-of-contents";
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  activeIndex,
  buildOutline,
  type Candidate,
  cleanLabel,
  type Level,
  type OutlineItem,
  sameOutline,
  scrollTarget,
  showsOutline,
} from "../lib/page-outline.ts";
import { usePageScrollFade, useScrollFade } from "../lib/use-scroll-fade.ts";
import { cn } from "../lib/utils.ts";
import { Button } from "./ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";

/** Never a block, nor inside one: tables (rows!), dialogs, the navigation, the outline itself, hidden content. */
const NEVER =
  "table, [role='dialog'], [role='alertdialog'], [data-sidebar], [data-page-outline], [data-outline-skip], [aria-hidden='true'], [hidden]";
/** Headings and groups inside these are parts of a card or a board, not sections of the page. */
const VIEW_BLOCK = '[data-page-block][data-page-kind="view"]';
const PARTS = `[data-view-card], [data-view-board], ${VIEW_BLOCK}`;
/** The current block is the last one whose top has passed this line (never lower than a quarter of the window). */
const LINE = 160;
/** A page change settles this long before the page is scanned again. */
const SETTLE_MS = 200;
const RETRY_MS = 250;
const RETRIES = 8;
const CLOSE_DELAY_MS = 140;
/** Air between the top of the window and a block's top after a jump. */
const AIR = 24;

const WIDE = "(min-width: 1024px) and (hover: hover)";
const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeWide(callback: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

function pageRoot(): Element | null {
  return document.querySelector("main[data-route]") ?? document.querySelector("main");
}

/** The height the page's own sticky top bar takes (the narrow-window bar), so a jump doesn't land under it. */
function stickyHeight(root: Element): number {
  const bar = root.querySelector(":scope > .sticky");
  return bar === null ? 0 : bar.getBoundingClientRect().height;
}

const isShown = (element: Element) => element.getClientRects().length > 0;

interface Scan {
  readonly elements: readonly Element[];
  readonly candidates: readonly Candidate[];
}

/** Reads the blocks of the page: the only place that knows which elements count. */
export function scanOutline(root: Element): Scan {
  const elements: Element[] = [];
  const candidates: Candidate[] = [];
  const seen = new Set<Element>();
  const add = (element: Element, text: string | null | undefined, level: Level) => {
    if (seen.has(element) || !isShown(element)) return;
    const label = cleanLabel(text);
    if (label === "") return;
    seen.add(element);
    const top = element.getBoundingClientRect().top + window.scrollY;
    candidates.push({ id: elements.length, label, level, top, viewBlock: element.matches(VIEW_BLOCK) });
    elements.push(element);
  };
  const allowed = (element: Element, parts: boolean) =>
    element.parentElement?.closest(NEVER) == null && (!parts || element.parentElement?.closest(PARTS) == null);
  const nested = (element: Element): number => (element.parentElement?.closest("[data-page-block]") != null ? 1 : 0);
  const clamp = (level: number): Level => (level <= 1 ? 1 : level === 2 ? 2 : 3);

  for (const element of root.querySelectorAll("[data-page-block]")) {
    if (!allowed(element, false)) continue;
    const named = element.getAttribute("data-page-block");
    const text =
      named !== null && named.trim() !== ""
        ? named
        : (element.querySelector("h1, h2, h3, h4")?.textContent ?? element.getAttribute("aria-label"));
    add(element, text, clamp(1 + nested(element)));
  }
  for (const element of root.querySelectorAll("h2, h3")) {
    if (!allowed(element, true)) continue;
    add(element, element.textContent, clamp((element.tagName === "H2" ? 1 : 2) + nested(element)));
  }
  for (const element of root.querySelectorAll("[data-view-stat]")) {
    if (!allowed(element, false) || element.closest(VIEW_BLOCK)) continue;
    // A card that has its own title is listed by that title.
    if (element.closest("[data-view-kind]")?.querySelector("h2, h3") != null) continue;
    add(element, element.getAttribute("aria-label") ?? "Key figures", clamp(2 + nested(element)));
  }
  for (const element of root.querySelectorAll("section[aria-label]")) {
    if (!allowed(element, true) || element.querySelector("h2, h3") != null) continue;
    add(element, element.getAttribute("aria-label"), clamp(1 + nested(element)));
  }
  return { elements, candidates };
}

interface Outline {
  readonly items: readonly OutlineItem[];
  /** Index into `items` of the current block; -1 when there is none. */
  readonly active: number;
  readonly go: (item: OutlineItem) => void;
}

function useOutline(): Outline {
  const [items, setItems] = useState<readonly OutlineItem[]>([]);
  const [active, setActive] = useState(-1);
  const elements = useRef<readonly Element[]>([]);
  const current = useRef<readonly OutlineItem[]>([]);
  const rescan = useRef<() => void>(() => {});

  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let observer: MutationObserver | undefined;
    let observed: Element | null = null;
    let tries = 0;

    const updateActive = () => {
      frame = 0;
      const list = current.current;
      if (list.length === 0) return setActive(-1);
      const root = pageRoot();
      const line = Math.min(LINE, window.innerHeight / 4) + (root === null ? 0 : stickyHeight(root));
      const tops = list.map((item) => {
        const element = elements.current[item.id];
        return element?.isConnected === true ? element.getBoundingClientRect().top : Number.POSITIVE_INFINITY;
      });
      const doc = document.documentElement;
      const atBottom = window.scrollY > 0 && window.scrollY + window.innerHeight >= doc.scrollHeight - 2;
      setActive(activeIndex(tops, line, atBottom));
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(updateActive);
    };

    const observe = (root: Element) => {
      if (observed === root) return;
      observer?.disconnect();
      observed = root;
      // Only changes to which nodes exist: attributes, text and the chart's drawing are not what the outline lists.
      observer = new MutationObserver((records) => {
        const relevant = records.some(
          (r) => !(r.target instanceof Element && r.target.closest("[data-page-outline], svg, canvas") !== null),
        );
        if (relevant) plan(SETTLE_MS);
      });
      observer.observe(root, { childList: true, subtree: true });
    };

    const run = () => {
      settle = undefined;
      const root = pageRoot();
      if (root === null) {
        if (tries++ < RETRIES) plan(RETRY_MS);
        return;
      }
      tries = 0;
      observe(root);
      const found = scanOutline(root);
      elements.current = found.elements;
      const doc = document.documentElement;
      const built = buildOutline(found.candidates);
      const next = showsOutline(built.length, doc.scrollHeight, window.innerHeight) ? built : [];
      current.current = next;
      setItems((previous) => (sameOutline(previous, next) ? previous : next));
      schedule();
    };
    function plan(ms: number) {
      if (settle !== undefined) clearTimeout(settle);
      settle = setTimeout(run, ms);
    }
    rescan.current = () => plan(0);

    const onResize = () => plan(SETTLE_MS);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("hashchange", onResize);
    plan(0);
    return () => {
      if (settle !== undefined) clearTimeout(settle);
      if (frame !== 0) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("hashchange", onResize);
    };
  }, []);

  const go = useCallback((item: OutlineItem) => {
    const element = elements.current[item.id];
    if (element === undefined || !element.isConnected) return rescan.current();
    const root = pageRoot();
    const margin = Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    const offset = Math.max(margin, AIR) + (root === null ? 0 : stickyHeight(root));
    const doc = document.documentElement;
    const top = scrollTarget(
      element.getBoundingClientRect().top,
      window.scrollY,
      offset,
      doc.scrollHeight - window.innerHeight,
    );
    window.scrollTo({ top, behavior: window.matchMedia(REDUCED).matches ? "auto" : "smooth" });
  }, []);

  return { items, active, go };
}

/** The wide variant: a column of lines on the right edge that opens into labels. */
function Rail(props: Outline) {
  const { items, active, go } = props;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const leave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const fade = useScrollFade<HTMLUListElement>("y");
  const open = hovered || focused;

  useEffect(
    () => () => {
      if (leave.current !== undefined) clearTimeout(leave.current);
    },
    [],
  );

  const enter = () => {
    if (leave.current !== undefined) clearTimeout(leave.current);
    leave.current = undefined;
    setHovered(true);
  };
  const exit = () => {
    if (leave.current !== undefined) clearTimeout(leave.current);
    leave.current = setTimeout(() => setHovered(false), CLOSE_DELAY_MS);
  };
  const key = (event: KeyboardEvent<HTMLUListElement>) => {
    const list = buttons.current;
    const at = document.activeElement instanceof HTMLButtonElement ? list.indexOf(document.activeElement) : -1;
    let to = -1;
    if (event.key === "ArrowDown") to = Math.min(list.length - 1, at + 1);
    else if (event.key === "ArrowUp") to = Math.max(0, at - 1);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = list.length - 1;
    else if (event.key === "Escape") {
      event.preventDefault();
      setHovered(false);
      setFocused(false);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return;
    } else return;
    event.preventDefault();
    list[to]?.focus();
  };
  const click = (event: MouseEvent<HTMLButtonElement>, item: OutlineItem) => {
    go(item);
    // A click with the pointer lets the labels close when the pointer leaves; the keyboard keeps its place.
    if (event.detail > 0) event.currentTarget.blur();
  };

  return (
    <nav aria-label="On this page" data-page-outline="rail" data-find-skip="" data-open={open ? "" : undefined}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the panel only tracks the pointer and focus to open the labels; every control inside is a button */}
      <div
        data-outline-panel=""
        onPointerEnter={(event) => event.pointerType !== "touch" && enter()}
        onPointerLeave={exit}
        onFocus={(event) => event.target.matches(":focus-visible") && setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
      >
        <ul ref={fade} onKeyDown={key}>
          {items.map((item, index) => (
            <li key={`${item.id}-${item.label}`}>
              <button
                type="button"
                ref={(node) => {
                  buttons.current[index] = node;
                  return () => {
                    buttons.current[index] = null;
                  };
                }}
                data-outline-line=""
                data-level={item.level}
                data-active={index === active ? "" : undefined}
                aria-current={index === active ? "location" : undefined}
                tabIndex={index === Math.max(active, 0) ? 0 : -1}
                onClick={(event) => click(event, item)}
              >
                <span data-outline-label="">{item.label}</span>
                <span data-outline-mark="" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

/** The narrow variant: the same list in a menu, from a small button at the bottom right. */
function Menu(props: Outline) {
  const { items, active, go } = props;
  return (
    <div data-page-outline="menu" data-find-skip="" className="fixed right-4 bottom-4 z-30">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="On this page" className="rounded-full shadow-md">
            <TableOfContents aria-hidden="true" size={16} strokeWidth={1.75} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="w-64 max-w-[calc(100vw-2rem)]">
          <DropdownMenuLabel>On this page</DropdownMenuLabel>
          {items.map((item, index) => (
            <DropdownMenuItem
              key={`${item.id}-${item.label}`}
              data-active={index === active ? "" : undefined}
              aria-current={index === active ? "location" : undefined}
              className={cn(
                "data-[active]:font-medium data-[active]:text-foreground",
                item.level === 2 && "pl-4",
                item.level === 3 && "pl-6",
              )}
              onSelect={() => go(item)}
            >
              <span className="min-w-0 truncate">{item.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function PageOutline() {
  usePageScrollFade();
  const outline = useOutline();
  const wide = useWide();
  if (outline.items.length === 0) return null;
  return wide ? <Rail {...outline} /> : <Menu {...outline} />;
}
