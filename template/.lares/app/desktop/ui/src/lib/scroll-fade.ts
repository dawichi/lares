/**
 * Scroll fades (spec/ui.md, Layout): a soft fade on the edge of a scrolling area that has more content past that
 * edge, so overflow is visible without a scrollbar. The decision is pure (`fadeEdges`); `attachScrollFade` wires
 * it to one element and `attachPageScrollFade` to the page. Both only write data attributes (`data-fade-start`,
 * `data-fade-end`, `data-page-fade-top`, `data-page-fade-bottom`); styles.css draws the fade, so nothing here
 * touches layout, React state or inline styles (the CSP refuses a style attribute). Reads happen at most once per
 * frame, and only when the area scrolls or changes size.
 */

export type FadeAxis = "x" | "y";

export interface FadeMetrics {
  /** How far the area is scrolled (scrollTop or scrollLeft). */
  readonly offset: number;
  /** The whole content's extent (scrollHeight or scrollWidth). */
  readonly size: number;
  /** The visible extent (clientHeight or clientWidth). */
  readonly viewport: number;
}

export interface FadeEdges {
  /** Content is hidden before the visible part (scrolled away from the start). */
  readonly start: boolean;
  /** Content is hidden after the visible part (more to scroll to). */
  readonly end: boolean;
}

/** Sub-pixel scroll positions and rounding must not flicker a fade on at an edge. */
const TOLERANCE = 1;

export function fadeEdges(metrics: FadeMetrics, tolerance = TOLERANCE): FadeEdges {
  const hidden = metrics.size - metrics.viewport;
  if (!(hidden > tolerance)) return { start: false, end: false };
  const offset = Math.max(0, metrics.offset);
  return { start: offset > tolerance, end: offset < hidden - tolerance };
}

function toggle(element: Element, name: string, on: boolean): void {
  if (on) {
    if (!element.hasAttribute(name)) element.setAttribute(name, "");
  } else if (element.hasAttribute(name)) {
    element.removeAttribute(name);
  }
}

/** Runs `update` once per frame however often `schedule` is called. Returns the scheduler and a cancel function. */
function perFrame(update: () => void): { schedule: () => void; cancel: () => void } {
  let frame = 0;
  return {
    schedule: () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    },
    cancel: () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

/** Largest number of direct children watched for a size change (a menu or a sidebar has a handful). */
const WATCHED_CHILDREN = 16;

/**
 * Keeps the fade attributes of one scrolling element current. Returns the function that stops it (and removes the
 * attributes). A missing `ResizeObserver` (an old engine) leaves the fade to follow scrolling only.
 */
export function attachScrollFade(element: HTMLElement, axis: FadeAxis): () => void {
  element.setAttribute("data-scroll-fade", axis);
  const frame = perFrame(() => {
    const metrics: FadeMetrics =
      axis === "y"
        ? { offset: element.scrollTop, size: element.scrollHeight, viewport: element.clientHeight }
        : { offset: element.scrollLeft, size: element.scrollWidth, viewport: element.clientWidth };
    const edges = fadeEdges(metrics);
    toggle(element, "data-fade-start", edges.start);
    toggle(element, "data-fade-end", edges.end);
  });
  element.addEventListener("scroll", frame.schedule, { passive: true });
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(frame.schedule);
    observer.observe(element);
    for (const child of Array.from(element.children).slice(0, WATCHED_CHILDREN)) observer.observe(child);
  }
  frame.schedule();
  return () => {
    frame.cancel();
    element.removeEventListener("scroll", frame.schedule);
    observer?.disconnect();
    element.removeAttribute("data-scroll-fade");
    element.removeAttribute("data-fade-start");
    element.removeAttribute("data-fade-end");
  };
}

/**
 * Keeps `data-page-fade-top` and `data-page-fade-bottom` on `<html>` current for the page's own scroll. The page
 * scrolls the document, so its height is watched through `<body>`.
 */
export function attachPageScrollFade(): () => void {
  const root = document.documentElement;
  const frame = perFrame(() => {
    const edges = fadeEdges({
      offset: window.scrollY,
      size: root.scrollHeight,
      viewport: window.innerHeight,
    });
    toggle(root, "data-page-fade-top", edges.start);
    toggle(root, "data-page-fade-bottom", edges.end);
  });
  window.addEventListener("scroll", frame.schedule, { passive: true });
  window.addEventListener("resize", frame.schedule);
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(frame.schedule);
    observer.observe(document.body);
  }
  frame.schedule();
  return () => {
    frame.cancel();
    window.removeEventListener("scroll", frame.schedule);
    window.removeEventListener("resize", frame.schedule);
    observer?.disconnect();
    root.removeAttribute("data-page-fade-top");
    root.removeAttribute("data-page-fade-bottom");
  };
}
