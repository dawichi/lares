/**
 * The page-focus handoff: after a navigation from the search (or a closed layer whose opener is gone), the focus goes
 * to the page's heading. It runs as soon as two things hold: the layer has closed (the caller asks then) and the page
 * shown is the one the address names (the shell reports each page it commits). It never waits for an animation frame
 * or a timer: a window that paints no frames (hidden, occluded, or a slow compositor) still gets the focus moved, and
 * nothing is left queued to run over a control focused later. The DOM side (guards and the focus itself) is injected,
 * so the scheduling is unit-tested without a browser.
 */

export interface PageFocusEnv {
  /** The route the page on screen renders (`data-route`), or null when no page is shown. */
  shownRoute(): string | null;
  /** The route the address names now: the page a navigation is going to. */
  wantedRoute(): string;
  /** Moves the focus to the page, unless something else holds it or a layer is open (the DOM guards). */
  focus(): void;
}

export interface PageFocus {
  /** Asks for the handoff: now if the page the address names is shown, else when the shell commits it. */
  request(): void;
  /** Drops a waiting handoff: a layer that takes the focus itself (the search, the find bar) keeps it. */
  cancel(): void;
  /** The shell committed a page: a waiting handoff runs if this is the page it waits for. */
  shown(): void;
  /** Whether a handoff is waiting for its page. */
  pending(): boolean;
}

export function pageFocus(env: PageFocusEnv): PageFocus {
  let waiting = false;
  const run = () => {
    if (!waiting) return;
    const shown = env.shownRoute();
    // The old page is still on screen (the address changed, the new page isn't committed yet): `shown` runs it.
    if (shown === null || shown !== env.wantedRoute()) return;
    waiting = false;
    env.focus();
  };
  return {
    request() {
      waiting = true;
      run();
    },
    cancel() {
      waiting = false;
    },
    shown: run,
    pending: () => waiting,
  };
}
