/**
 * Contextual Back (spec/ui.md, Layout). A detail page's Back goes where this visit came from, not always to the
 * page's fixed parent. The browser's own history stays the source of truth: every history entry of this document
 * carries an opaque id in `history.state` (next to whatever else the state holds), and an in-memory map keeps, for
 * each id, the entry the visit came from, the page's scroll position and the link it was left through.
 *
 * Nothing is persisted. After a reload, a deep link or a traversal to an entry this document never stamped, there
 * is no verified previous entry, and Back falls back to the page's fixed parent.
 *
 * Pure of the browser: every effect goes through `NavigationEnv`, so the rules are unit-tested with a fake
 * history (deterministic, no DOM).
 */

/** The `history.state` key. Other state is preserved next to it. */
export const STATE_KEY = "lares-entry";

const ID = /^[a-z0-9]{6,32}\.\d{1,9}$/;
/** Entries kept in memory; older ones read as "unknown" and Back falls back to the parent. */
const MAX_ENTRIES = 500;
/** How long a restore keeps trying while the page loads (charts and the vault load asynchronously). */
const RESTORE_LIMIT_MS = 5000;
/** Frames the position must hold at the target, with an unchanged page height, before a restore is done. */
const SETTLED_FRAMES = 36;
/** A click's link counts as the way out of a page only if navigation follows this soon after. */
const ORIGIN_LIFETIME_MS = 1500;
/** If `history.back()` hasn't moved this soon, go to the same page by address instead. */
const BACK_GRACE_MS = 300;

/** The link a visit left through, found again by its attribute when the visit is returned to. */
export interface Origin {
  readonly attribute: "data-expand-view" | "href";
  readonly value: string;
}

export interface Entry {
  readonly id: string;
  /** The entry's address as the browser showed it (`#/...`), never an access token. */
  hash: string;
  /** The entry this one was reached from by a new navigation; null when unknown. */
  readonly previous: string | null;
  scroll: { x: number; y: number };
  origin: Origin | null;
  /** The link this entry was opened through, kept for the entry's life (unlike `origin`, which is the way out). */
  readonly via: Origin | null;
}

export interface NavigationEnv {
  readonly history: {
    readonly state: unknown;
    replaceState(data: unknown, unused: string): void;
    back(): void;
    /** Absent in an environment that can't step forward: forward then stays with the browser. */
    forward?(): void;
  };
  readonly location: { readonly hash: string };
  /** A fresh random token per document, so ids from an earlier document are recognised as foreign. */
  token(): string;
  now(): number;
  scrollPosition(): { x: number; y: number };
  scrollTo(x: number, y: number): void;
  /** The scrollable range now: the largest scroll offset and the page height. */
  extent(): { maxY: number; height: number };
  /** Runs `callback` on the next frame; returns a cancel function. */
  frame(callback: () => void): () => void;
  later(callback: () => void, ms: number): () => void;
  /** True when nothing is focused, or the focused element is no longer on the page. */
  focusIdle(): boolean;
  /** Focuses the link without scrolling; false when it isn't on the page (yet). */
  focusOrigin(origin: Origin): boolean;
  /** Last resort when `history.back()` didn't move: show the same address. */
  navigate(hash: string): void;
}

interface Restore {
  readonly entry: Entry;
  readonly deadline: number;
  readonly focus: boolean;
  cancel: () => void;
  stable: number;
  height: number;
  scrolled: boolean;
  focused: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readId(state: unknown): string | null {
  if (!isRecord(state)) return null;
  const value = state[STATE_KEY];
  return typeof value === "string" && ID.test(value) ? value : null;
}

/** The access token of web mode lives in the first address; it never becomes part of an entry. */
export function safeHash(hash: string): string {
  return /^#token=/.test(hash) ? "" : hash;
}

export class Navigation {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private readonly token: string;
  private counter = 0;
  private current: Entry | null = null;
  private restore: Restore | null = null;
  private pendingOrigin: { readonly origin: Origin; readonly at: number } | null = null;
  private going: { readonly from: string; cancel: () => void } | null = null;
  private revision = 0;
  private arrivalCount = 0;
  /** For an entry that was stepped back from, the entry a Forward goes to (known only when it was one step). */
  private readonly forwardOf = new Map<string, string>();
  /** False when the state can't carry an id (a non-object state set by something else). */
  private stampable = true;

  constructor(private readonly env: NavigationEnv) {
    this.token = env.token();
  }

  /** Starts at the current entry. A reload or deep link lands here with no known previous entry. */
  start(): void {
    this.sync();
  }

  // --- reading -----------------------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Changes whenever what `contextual` would answer may have changed. */
  version = (): number => this.revision;

  /** Counts every arrival at an entry (new or returned to), so a caller can tell a navigation happened meanwhile. */
  arrivals = (): number => this.arrivalCount;

  /** The current entry, when it was opened by a link and the entry before it is verified and a different page. */
  entered(
    canonical: (hash: string) => string,
  ): { readonly here: Entry; readonly before: Entry; readonly via: Origin } | null {
    const here = this.current;
    const before = this.contextual(canonical);
    if (here === null || before === null || here.via === null) return null;
    return { here, before, via: here.via };
  }

  /** The entry the current page was reached from, when it is verified and a different page. */
  contextual(canonical: (hash: string) => string): Entry | null {
    const now = this.current;
    if (now === null || now.previous === null) return null;
    const before = this.entries.get(now.previous);
    if (before === undefined) return null;
    return canonical(before.hash) === canonical(now.hash) ? null : before;
  }

  /** Tells readers that what they derive from the entries (the home page's address, a page's name) changed. */
  refresh(): void {
    this.revision += 1;
    for (const listener of [...this.listeners]) listener();
  }

  // --- events ------------------------------------------------------------------------------------------------

  /** Call on `popstate` and on `hashchange`; both are safe, in either order and more than once. */
  sync(): void {
    const id = readId(this.env.history.state);
    const hash = safeHash(this.env.location.hash);
    const here = this.current;
    if (here !== null && id === here.id) {
      here.hash = hash;
      return;
    }
    const known = id === null ? undefined : this.entries.get(id);
    if (known !== undefined) {
      // One step back from the entry that was opened from `known`: that entry is where Forward goes.
      if (here !== null && here.previous === known.id) this.forwardOf.set(known.id, here.id);
      this.leave(here);
      this.current = known;
      known.hash = hash;
      this.arrived();
      this.begin(known);
      return;
    }
    // The same address with the state lost (a link to the page already shown): still the same entry.
    if (here !== null && id === null && hash === here.hash) {
      this.stamp(here);
      return;
    }
    // A new entry. An id from an earlier document, or no current entry, means no verified previous one.
    const previous = this.stampable && id === null && here !== null ? here.id : null;
    const via = previous === null ? null : this.pendingVia();
    if (here !== null) this.forwardOf.delete(here.id);
    this.leave(here);
    const entry: Entry = {
      id: `${this.token}.${++this.counter}`,
      hash,
      previous,
      scroll: { x: 0, y: 0 },
      origin: null,
      via,
    };
    this.entries.set(entry.id, entry);
    this.trim();
    this.current = entry;
    this.stamp(entry);
    this.arrived();
    // A new page starts at the top, like any navigation.
    this.cancelRestore();
    this.env.scrollTo(0, 0);
  }

  /** A same-hash activation can drop history.state without firing either navigation event. */
  repairCurrent(): void {
    const entry = this.current;
    if (entry && this.env.history.state === null && entry.hash === this.env.location.hash) this.stamp(entry);
  }

  /** A click on a link inside the page content: if navigation follows, this is the link to return focus to. */
  noteClick(origin: Origin | null): void {
    this.repairCurrent();
    this.pendingOrigin = origin === null ? null : { origin, at: this.env.now() };
  }

  /** The reader scrolled, typed or tapped: stop restoring anything. */
  interrupt(): void {
    this.cancelRestore();
  }

  /** The Back link, plain click: go to the previous entry. False means "let the link's address work". */
  back(canonical: (hash: string) => string): boolean {
    this.repairCurrent();
    const before = this.contextual(canonical);
    const here = this.current;
    if (before === null || here === null) return false;
    // A second click while the first is still travelling must not go back twice.
    if (this.going !== null) return true;
    const target = canonical(before.hash);
    const cancel = this.env.later(() => {
      this.going = null;
      if (this.current === here) this.env.navigate(target);
    }, BACK_GRACE_MS);
    this.going = { from: here.id, cancel };
    this.env.history.back();
    return true;
  }

  /** The entry a Forward goes to, when this document verified it: the one stepped back from, a different page. */
  private forwardTarget(canonical: (hash: string) => string): Entry | null {
    const here = this.current;
    if (here === null || this.env.history.forward === undefined) return null;
    const next = this.entries.get(this.forwardOf.get(here.id) ?? "");
    return next === undefined || canonical(next.hash) === canonical(here.hash) ? null : next;
  }

  canForward(canonical: (hash: string) => string): boolean {
    return this.forwardTarget(canonical) !== null;
  }

  /** Forward, plain: only to the entry that was stepped back from, never to one this document doesn't know. */
  forward(canonical: (hash: string) => string): boolean {
    const here = this.current;
    if (here === null || this.forwardTarget(canonical) === null) return false;
    // A second press while the first is still travelling must not go forward twice.
    if (this.going !== null) return true;
    const cancel = this.env.later(() => {
      this.going = null;
    }, BACK_GRACE_MS);
    this.going = { from: here.id, cancel };
    this.env.history.forward?.();
    return true;
  }

  // --- internals ---------------------------------------------------------------------------------------------

  /** The link just clicked, if it is recent enough to be the way into the entry being created. */
  private pendingVia(): Origin | null {
    const pending = this.pendingOrigin;
    return pending !== null && this.env.now() - pending.at <= ORIGIN_LIFETIME_MS ? pending.origin : null;
  }

  private arrived(): void {
    this.arrivalCount += 1;
    if (this.going !== null) {
      this.going.cancel();
      this.going = null;
    }
    this.refresh();
  }

  private leave(entry: Entry | null): void {
    if (entry === null) return;
    // While a restore is unfinished the page isn't where it will be: keep the position being restored.
    if (this.restore?.entry !== entry) entry.scroll = this.env.scrollPosition();
    entry.origin = this.pendingVia();
    this.pendingOrigin = null;
  }

  private stamp(entry: Entry): void {
    if (!this.stampable) return;
    const state = this.env.history.state;
    if (state !== null && state !== undefined && !isRecord(state)) {
      // Something else owns a non-object state: leave it alone, and stay unverified.
      this.stampable = false;
      return;
    }
    try {
      this.env.history.replaceState({ ...(isRecord(state) ? state : {}), [STATE_KEY]: entry.id }, "");
    } catch {
      // The browser refused: nothing can be verified, so Back keeps its fixed parent.
      this.stampable = false;
    }
  }

  private trim(): void {
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined || oldest === this.current?.id) break;
      this.entries.delete(oldest);
    }
  }

  private cancelRestore(): void {
    this.restore?.cancel();
    this.restore = null;
  }

  /** Returns to a known entry: its scroll position, and focus on the link it was left through. */
  private begin(entry: Entry): void {
    this.cancelRestore();
    const restore: Restore = {
      entry,
      deadline: this.env.now() + RESTORE_LIMIT_MS,
      focus: entry.origin !== null,
      cancel: () => {},
      stable: 0,
      height: -1,
      scrolled: false,
      focused: false,
    };
    this.restore = restore;
    const run = () => {
      if (this.restore !== restore) return;
      this.tick(restore);
      if (this.restore === restore) restore.cancel = this.env.frame(run);
    };
    restore.cancel = this.env.frame(run);
  }

  private tick(restore: Restore): void {
    const { entry } = restore;
    const { maxY, height } = this.env.extent();
    if (height !== restore.height) {
      restore.height = height;
      restore.stable = 0;
    }
    const target = entry.scroll.y;
    const at = this.env.scrollPosition();
    // Only scroll once the page is tall enough: a half-loaded page would clamp the position.
    if (maxY >= target - 1) {
      if (Math.abs(at.y - target) > 1 || Math.abs(at.x - entry.scroll.x) > 1) {
        this.env.scrollTo(entry.scroll.x, target);
      } else {
        restore.stable += 1;
      }
      restore.scrolled = true;
    }
    if (restore.focus && !restore.focused && restore.scrolled && entry.origin !== null && this.env.focusIdle()) {
      restore.focused = this.env.focusOrigin(entry.origin);
    }
    const done = restore.stable >= SETTLED_FRAMES && (!restore.focus || restore.focused);
    if (done || this.env.now() >= restore.deadline) this.restore = null;
  }
}

// --- scoped keys and mouse buttons ---------------------------------------------------------------------------

const EDITABLE =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"], [role="slider"]';
/** Anything that owns Escape or the pointer while it is open: dialogs, menus, popovers, tooltips (Radix and the chart's). */
const OVERLAY =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [aria-modal="true"], dialog[open], [data-radix-popper-content-wrapper], [data-chart-tooltip], [aria-haspopup][aria-expanded="true"]';

/** True for a text field, a select, a contenteditable region or a widget that uses the keyboard itself. */
export function isEditable(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false;
  const element = target as { isContentEditable?: unknown; closest?: unknown };
  if (element.isContentEditable === true) return true;
  return typeof element.closest === "function" && (element.closest as (s: string) => unknown)(EDITABLE) !== null;
}

/** True while a dialog, menu, popover or tooltip is on the page. */
export function overlayOpen(root: { querySelector(selector: string): unknown }): boolean {
  return root.querySelector(OVERLAY) !== null;
}

export interface ShortcutEnv {
  /** The desktop app (Tauri), where mouse side buttons are handled; a browser keeps its own. */
  readonly desktop: boolean;
  overlayOpen(): boolean;
  editable(target: unknown): boolean;
}

/** What the controller reads of a DOM `KeyboardEvent`. */
export interface KeyLike {
  readonly key: string;
  readonly keyCode: number;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
  readonly target: unknown;
  preventDefault(): void;
}

/** What the controller reads of a DOM `MouseEvent`. */
export interface MouseLike {
  readonly button: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}

/** DOM `MouseEvent.button` for the side buttons. */
const BUTTON_BACK = 3;
const BUTTON_FORWARD = 4;

/**
 * Escape and the mouse's side buttons, scoped so they never take what isn't theirs.
 *
 * - Escape goes back only from a standalone view that was opened through the expand link of the area page it returns
 *   to (`expandedFrom`), and never from a Views card, a deep link or a reload: those have no such verified entry.
 * - It does nothing for a held key, an input method, a modifier, an editable control, an open overlay or tooltip, or
 *   an event something else already used. The overlay is read in the capture phase, before any handler dismisses it:
 *   the same key never closes an overlay and navigates too. The decision runs in the bubble phase, after the others
 *   had their say (`defaultPrevented`, `stopPropagation`).
 * - Side buttons (desktop app only) walk the history only to entries this document verified, and claim the event so
 *   a webview that navigates natively doesn't move a second time. When there is nothing verified, or something else
 *   already handled the press, the webview's own behaviour is left alone.
 */
export class Shortcuts {
  private snapshot: { readonly event: KeyLike; readonly allowed: boolean } | null = null;
  private pressed: { readonly button: number; readonly arrivals: number } | null = null;
  private consumed: number | null = null;

  constructor(
    private readonly nav: Navigation,
    private readonly env: ShortcutEnv,
    private readonly canonical: (hash: string) => string,
    /** True when `here` is the standalone view opened through the expand link `via` of the page `before`. */
    private readonly expandedFrom: (before: string, here: string, via: Origin) => boolean,
  ) {}

  /** Capture phase of `keydown`: what is on the page before anything reacts to the key. */
  keyCapture(event: KeyLike): void {
    this.snapshot = null;
    if (event.key !== "Escape") return;
    const allowed =
      !event.defaultPrevented &&
      !event.repeat &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) &&
      !this.env.editable(event.target) &&
      !this.env.overlayOpen();
    this.snapshot = { event, allowed };
  }

  /** Bubble phase of `keydown`, on the window: runs only if nothing stopped the event on its way up. */
  keyBubble(event: KeyLike): void {
    const snapshot = this.snapshot;
    this.snapshot = null;
    if (snapshot === null || snapshot.event !== event || !snapshot.allowed || event.defaultPrevented) return;
    const entered = this.nav.entered(this.canonical);
    if (
      entered === null ||
      !this.expandedFrom(this.canonical(entered.before.hash), this.canonical(entered.here.hash), entered.via)
    ) {
      return;
    }
    if (this.nav.back(this.canonical)) event.preventDefault();
  }

  /** `mousedown`, capture phase: remembers the press, and claims it when a verified entry is there to go to. */
  mouseDown(event: MouseLike): void {
    this.pressed = null;
    this.consumed = null;
    if (!this.takes(event)) return;
    this.pressed = { button: event.button, arrivals: this.nav.arrivals() };
    if (this.available(event.button)) event.preventDefault();
  }

  /** `mouseup`, capture phase: the navigation itself. */
  mouseUp(event: MouseLike): void {
    const pressed = this.pressed;
    this.pressed = null;
    if (!this.takes(event)) return;
    // The webview already navigated during this press: that was the one navigation.
    if (pressed?.button === event.button && pressed.arrivals !== this.nav.arrivals()) return;
    const done = event.button === BUTTON_BACK ? this.nav.back(this.canonical) : this.nav.forward(this.canonical);
    if (!done) return;
    event.preventDefault();
    this.consumed = event.button;
  }

  /** `auxclick`: the click that follows a handled press must not do anything either. */
  auxClick(event: MouseLike): void {
    if (this.consumed !== event.button) return;
    this.consumed = null;
    event.preventDefault();
  }

  private takes(event: MouseLike): boolean {
    return (
      this.env.desktop &&
      (event.button === BUTTON_BACK || event.button === BUTTON_FORWARD) &&
      !event.defaultPrevented &&
      !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) &&
      !this.env.overlayOpen()
    );
  }

  private available(button: number): boolean {
    return button === BUTTON_BACK ? this.nav.contextual(this.canonical) !== null : this.nav.canForward(this.canonical);
  }
}
