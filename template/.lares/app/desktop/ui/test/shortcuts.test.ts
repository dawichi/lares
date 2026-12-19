import { describe, expect, test } from "bun:test";
import {
  isEditable,
  type KeyLike,
  type MouseLike,
  Navigation,
  type NavigationEnv,
  type Origin,
  overlayOpen,
  type ShortcutEnv,
  Shortcuts,
} from "../src/lib/navigation.ts";
import { isDesktopOrigin } from "../src/lib/origin.ts";

/** One tab's session history, with Back and Forward that travel like a browser's (synchronously, here). */
class Browser {
  readonly entries: { hash: string; state: unknown }[];
  index = 0;
  time = 0;
  backs = 0;
  forwards = 0;
  /** True: the history call is made but the browser doesn't move (the fallback and guard tests). */
  stuck = false;
  timers: { at: number; run: () => void }[] = [];
  nav!: Navigation;

  constructor(hash = "") {
    this.entries = [{ hash, state: null }];
  }

  env = (withForward = true): NavigationEnv => {
    const browser = this;
    return {
      history: {
        get state() {
          return browser.entries[browser.index]?.state ?? null;
        },
        replaceState: (data) => {
          const entry = browser.entries[browser.index];
          if (entry !== undefined) entry.state = data;
        },
        back: () => {
          browser.backs += 1;
          if (!browser.stuck) browser.go(-1);
        },
        ...(withForward
          ? {
              forward: () => {
                browser.forwards += 1;
                if (!browser.stuck) browser.go(1);
              },
            }
          : {}),
      },
      location: {
        get hash() {
          return browser.entries[browser.index]?.hash ?? "";
        },
      },
      token: () => "docabcdef",
      now: () => this.time,
      scrollPosition: () => ({ x: 0, y: 0 }),
      scrollTo: () => {},
      extent: () => ({ maxY: 0, height: 0 }),
      frame: () => () => {},
      later: (callback, ms) => {
        const timer = { at: this.time + ms, run: callback };
        this.timers.push(timer);
        return () => {
          this.timers = this.timers.filter((t) => t !== timer);
        };
      },
      focusIdle: () => true,
      focusOrigin: () => false,
      navigate: (hash) => this.push(hash),
    };
  };

  load(withForward = true): Navigation {
    this.nav = new Navigation(this.env(withForward));
    this.nav.start();
    return this.nav;
  }

  /** A link click: the page notes the link, then the address changes. */
  click(hash: string, origin: Origin | null): void {
    this.nav.noteClick(origin);
    this.push(hash);
  }

  push(hash: string): void {
    this.entries.splice(this.index + 1, this.entries.length, { hash, state: null });
    this.index += 1;
    this.nav.sync();
  }

  go(delta: number): void {
    const next = this.index + delta;
    if (next < 0 || next >= this.entries.length) return;
    this.index = next;
    this.nav.sync();
  }

  get hash(): string {
    return this.entries[this.index]?.hash ?? "";
  }
}

const canonical = (hash: string) => (hash === "" || hash === "#/" ? "#/daily" : hash);
const EXPAND = (name: string): Origin => ({ attribute: "data-expand-view", value: name });
const LINK = (href: string): Origin => ({ attribute: "href", value: href });

/** The router's rule, over plain addresses. */
function expandedFrom(before: string, here: string, via: Origin): boolean {
  const area = /^#\/areas\/[^/]+/.test(before);
  const view = /^#\/views\/(.+)$/.exec(here)?.[1];
  return via.attribute === "data-expand-view" && area && view === via.value;
}

class Key implements KeyLike {
  defaultPrevented = false;
  stopped = false;
  constructor(
    readonly key = "Escape",
    readonly init: Partial<Omit<KeyLike, "key" | "preventDefault" | "defaultPrevented">> = {},
  ) {}
  get keyCode() {
    return this.init.keyCode ?? 27;
  }
  get repeat() {
    return this.init.repeat ?? false;
  }
  get isComposing() {
    return this.init.isComposing ?? false;
  }
  get altKey() {
    return this.init.altKey ?? false;
  }
  get ctrlKey() {
    return this.init.ctrlKey ?? false;
  }
  get metaKey() {
    return this.init.metaKey ?? false;
  }
  get shiftKey() {
    return this.init.shiftKey ?? false;
  }
  get target() {
    return this.init.target ?? null;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
}

class Mouse implements MouseLike {
  defaultPrevented: boolean;
  constructor(
    readonly button: number,
    init: { prevented?: boolean; mods?: Partial<Pick<MouseLike, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">> } = {},
  ) {
    this.defaultPrevented = init.prevented ?? false;
    this.altKey = init.mods?.altKey ?? false;
    this.ctrlKey = init.mods?.ctrlKey ?? false;
    this.metaKey = init.mods?.metaKey ?? false;
    this.shiftKey = init.mods?.shiftKey ?? false;
  }
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  preventDefault() {
    this.defaultPrevented = true;
  }
}

interface Page {
  readonly browser: Browser;
  readonly keys: Shortcuts;
  readonly state: { overlay: boolean; editable: boolean };
  /** Dispatches Escape like the DOM: capture, then the page's own handlers, then bubble (unless stopped). */
  press(event: Key, handlers?: (event: Key, state: Page["state"]) => void): void;
}

/** An area page with a view, opened on its own through `origin`; the page is a desktop app by default. */
function open(origin: Origin | null, options: { desktop?: boolean; to?: string } = {}): Page {
  const browser = new Browser();
  browser.load();
  browser.push("#/areas/health");
  browser.time += 10;
  browser.click(options.to ?? "#/views/steps", origin);
  const state = { overlay: false, editable: false };
  const env: ShortcutEnv = {
    desktop: options.desktop ?? true,
    overlayOpen: () => state.overlay,
    editable: () => state.editable,
  };
  const keys = new Shortcuts(browser.nav, env, canonical, expandedFrom);
  return {
    browser,
    keys,
    state,
    press(event, handlers) {
      keys.keyCapture(event);
      handlers?.(event, state);
      if (!event.stopped) keys.keyBubble(event);
    },
  };
}

describe("Escape from a standalone view", () => {
  test("goes back to the area page it was expanded from, once", () => {
    const page = open(EXPAND("steps"));
    const event = new Key();
    page.press(event);
    expect(page.browser.hash).toBe("#/areas/health");
    expect(page.browser.backs).toBe(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test("works for the menu's 'Open on its own' item, which is the same marked link", () => {
    // Both links carry the same data-expand-view value: the menu item is just another way to follow it.
    const page = open(EXPAND("steps"));
    page.press(new Key());
    expect(page.browser.hash).toBe("#/areas/health");
  });

  test("still works after going back and forward again", () => {
    const page = open(EXPAND("steps"));
    page.browser.go(-1);
    page.browser.go(1);
    expect(page.browser.hash).toBe("#/views/steps");
    page.press(new Key());
    expect(page.browser.hash).toBe("#/areas/health");
  });

  test("does nothing from the Views list, a deep link, a reload or a plain link", () => {
    const viaList = open(LINK("#/views/steps"));
    viaList.press(new Key());
    expect(viaList.browser.backs).toBe(0);
    expect(viaList.browser.hash).toBe("#/views/steps");

    const noOrigin = open(null);
    noOrigin.press(new Key());
    expect(noOrigin.browser.backs).toBe(0);

    // A reload is a fresh document: no verified previous entry, whatever the history holds.
    const reloaded = open(EXPAND("steps"));
    const nav = reloaded.browser.load();
    const keys = new Shortcuts(
      nav,
      { desktop: true, overlayOpen: () => false, editable: () => false },
      canonical,
      expandedFrom,
    );
    const event = new Key();
    keys.keyCapture(event);
    keys.keyBubble(event);
    expect(reloaded.browser.backs).toBe(0);
    expect(event.defaultPrevented).toBe(false);

    // A deep link: the first entry of the document.
    const deep = new Browser("#/views/steps");
    deep.load();
    const deepKeys = new Shortcuts(
      deep.nav,
      { desktop: true, overlayOpen: () => false, editable: () => false },
      canonical,
      expandedFrom,
    );
    deepKeys.keyCapture(event);
    deepKeys.keyBubble(event);
    expect(deep.backs).toBe(0);
  });

  test("the expand link must be the one of this view, from an area page", () => {
    const other = open(EXPAND("sleep"));
    other.press(new Key());
    expect(other.browser.backs).toBe(0);

    // The same marked link followed from something other than an area page isn't an expansion.
    const page = open(EXPAND("steps"));
    page.browser.go(-1);
    page.browser.push("#/notes/a.md");
    page.browser.click("#/views/steps", EXPAND("steps"));
    page.press(new Key());
    expect(page.browser.backs).toBe(0);
  });

  test("a click that led nowhere, long ago, doesn't make a later visit an expansion", () => {
    const browser = new Browser();
    browser.load();
    browser.push("#/areas/health");
    browser.nav.noteClick(EXPAND("steps"));
    browser.time += 5000;
    browser.push("#/views/steps");
    const keys = new Shortcuts(
      browser.nav,
      { desktop: true, overlayOpen: () => false, editable: () => false },
      canonical,
      expandedFrom,
    );
    const event = new Key();
    keys.keyCapture(event);
    keys.keyBubble(event);
    expect(browser.backs).toBe(0);
  });

  test("ignores a held key, an input method, keyCode 229 and every modifier", () => {
    for (const init of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
    ]) {
      const page = open(EXPAND("steps"));
      const event = new Key("Escape", init);
      page.press(event);
      expect(page.browser.backs).toBe(0);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  test("ignores other keys", () => {
    const page = open(EXPAND("steps"));
    page.press(new Key("Backspace", { keyCode: 8 }));
    page.press(new Key("Enter", { keyCode: 13 }));
    expect(page.browser.backs).toBe(0);
  });

  test("ignores an editable control", () => {
    const page = open(EXPAND("steps"));
    page.state.editable = true;
    page.press(new Key());
    expect(page.browser.backs).toBe(0);
  });

  test("ignores an event already prevented, and one that was stopped on the way up", () => {
    const prevented = open(EXPAND("steps"));
    const first = new Key();
    first.preventDefault();
    prevented.press(first);
    expect(prevented.browser.backs).toBe(0);

    const late = open(EXPAND("steps"));
    late.press(new Key(), (event) => event.preventDefault());
    expect(late.browser.backs).toBe(0);

    const stopped = open(EXPAND("steps"));
    stopped.press(new Key(), (event) => {
      event.stopped = true;
    });
    expect(stopped.browser.backs).toBe(0);
  });

  test("one key does one thing: an overlay that the key dismisses is not followed by a navigation", () => {
    const page = open(EXPAND("steps"));
    page.state.overlay = true;
    // The dialog, menu or tooltip closes on this very key, before the bubble phase reads the page.
    page.press(new Key(), (event, state) => {
      state.overlay = false;
      event.preventDefault();
    });
    expect(page.browser.backs).toBe(0);
    expect(page.browser.hash).toBe("#/views/steps");

    // Even a handler that closes it without preventing the event doesn't let the same key navigate.
    const quiet = open(EXPAND("steps"));
    quiet.state.overlay = true;
    quiet.press(new Key(), (_event, state) => {
      state.overlay = false;
    });
    expect(quiet.browser.backs).toBe(0);

    // The next Escape, with nothing open, goes back.
    quiet.press(new Key());
    expect(quiet.browser.hash).toBe("#/areas/health");
  });

  test("a second Escape while the first is travelling doesn't go back twice", () => {
    const page = open(EXPAND("steps"));
    page.browser.stuck = true;
    page.press(new Key());
    page.press(new Key());
    expect(page.browser.backs).toBe(1);
  });

  test("when the browser doesn't move, the area page is shown by its address", () => {
    const page = open(EXPAND("steps"));
    page.browser.stuck = true;
    page.press(new Key());
    page.browser.time += 400;
    for (const timer of page.browser.timers.splice(0)) timer.run();
    expect(page.browser.hash).toBe("#/areas/health");
  });
});

describe("mouse side buttons", () => {
  const BACK = 3;
  const FORWARD = 4;
  /** A press as the DOM sends it: down, up, then the click that follows. */
  function press(page: Page, button: number, init?: ConstructorParameters<typeof Mouse>[1]) {
    const down = new Mouse(button, init);
    const up = new Mouse(button, init);
    const click = new Mouse(button, init);
    page.keys.mouseDown(down);
    page.keys.mouseUp(up);
    page.keys.auxClick(click);
    return { down, up, click };
  }

  test("button 3 goes back once and claims the whole press", () => {
    const page = open(LINK("#/views/steps"));
    const { down, up, click } = press(page, BACK);
    expect(page.browser.hash).toBe("#/areas/health");
    expect(page.browser.backs).toBe(1);
    expect([down.defaultPrevented, up.defaultPrevented, click.defaultPrevented]).toEqual([true, true, true]);
  });

  test("button 4 goes forward to the entry that was stepped back from, and only to it", () => {
    const page = open(LINK("#/views/steps"));
    expect(press(page, FORWARD).up.defaultPrevented).toBe(false);
    expect(page.browser.forwards).toBe(0);
    press(page, BACK);
    const { up } = press(page, FORWARD);
    expect(page.browser.hash).toBe("#/views/steps");
    expect(page.browser.forwards).toBe(1);
    expect(up.defaultPrevented).toBe(true);
    // Nothing left to go forward to.
    expect(press(page, FORWARD).up.defaultPrevented).toBe(false);
    expect(page.browser.forwards).toBe(1);
  });

  test("a new page after going back forgets the forward entry", () => {
    const page = open(LINK("#/views/steps"));
    press(page, BACK);
    page.browser.click("#/areas/home", null);
    const event = press(page, FORWARD);
    expect(event.up.defaultPrevented).toBe(false);
    expect(page.browser.forwards).toBe(0);
  });

  test("never goes outside verified entries: a first page, a deep link and a reload are left to the webview", () => {
    const browser = new Browser("#/views/steps");
    browser.load();
    const keys = new Shortcuts(
      browser.nav,
      { desktop: true, overlayOpen: () => false, editable: () => false },
      canonical,
      expandedFrom,
    );
    const down = new Mouse(BACK);
    const up = new Mouse(BACK);
    keys.mouseDown(down);
    keys.mouseUp(up);
    expect(browser.backs).toBe(0);
    expect(down.defaultPrevented).toBe(false);
    expect(up.defaultPrevented).toBe(false);
  });

  test("an environment that can't step forward leaves Forward alone", () => {
    const browser = new Browser();
    browser.load(false);
    browser.push("#/areas/health");
    browser.click("#/views/steps", null);
    const keys = new Shortcuts(
      browser.nav,
      { desktop: true, overlayOpen: () => false, editable: () => false },
      canonical,
      expandedFrom,
    );
    keys.mouseDown(new Mouse(BACK));
    keys.mouseUp(new Mouse(BACK));
    const up = new Mouse(FORWARD);
    keys.mouseDown(new Mouse(FORWARD));
    keys.mouseUp(up);
    expect(up.defaultPrevented).toBe(false);
  });

  test("a browser (not the desktop app) keeps its own buttons", () => {
    const page = open(LINK("#/views/steps"), { desktop: false });
    const { down, up } = press(page, BACK);
    expect(page.browser.backs).toBe(0);
    expect(down.defaultPrevented || up.defaultPrevented).toBe(false);
  });

  test("other buttons and modified presses are ignored", () => {
    const page = open(LINK("#/views/steps"));
    for (const button of [0, 1, 2, 5]) press(page, button);
    press(page, BACK, { mods: { shiftKey: true } });
    press(page, BACK, { mods: { ctrlKey: true } });
    press(page, BACK, { mods: { altKey: true } });
    press(page, BACK, { mods: { metaKey: true } });
    expect(page.browser.backs).toBe(0);
  });

  test("an event something else already handled is honoured", () => {
    const page = open(LINK("#/views/steps"));
    press(page, BACK, { prevented: true });
    expect(page.browser.backs).toBe(0);
    expect(page.browser.hash).toBe("#/views/steps");
  });

  test("an open overlay or dialog keeps the button for the webview", () => {
    const page = open(LINK("#/views/steps"));
    page.state.overlay = true;
    press(page, BACK);
    expect(page.browser.backs).toBe(0);
  });

  test("a webview that already navigated during the press isn't followed by a second step", () => {
    const page = open(LINK("#/views/steps"));
    page.browser.push("#/areas/home");
    const down = new Mouse(BACK);
    const up = new Mouse(BACK);
    page.keys.mouseDown(down);
    // The webview acts on the press itself (not prevented in time): the address moves by one.
    page.browser.go(-1);
    page.keys.mouseUp(up);
    expect(page.browser.backs).toBe(0);
    expect(up.defaultPrevented).toBe(false);
    expect(page.browser.hash).toBe("#/views/steps");
  });

  test("repeated presses while travelling go back once", () => {
    const page = open(LINK("#/views/steps"));
    page.browser.stuck = true;
    page.keys.mouseUp(new Mouse(BACK));
    page.keys.mouseUp(new Mouse(BACK));
    expect(page.browser.backs).toBe(1);
  });

  test("a handled press doesn't leave its claim on the next, unrelated click", () => {
    const page = open(LINK("#/views/steps"));
    press(page, BACK);
    const click = new Mouse(BACK);
    page.keys.auxClick(click);
    expect(click.defaultPrevented).toBe(false);
  });
});

describe("what counts as editable, and as an overlay", () => {
  const element = (matches: boolean, editable = false) => ({
    isContentEditable: editable,
    closest: (selector: string) => (matches && selector.includes("textarea") ? {} : null),
  });

  test("inputs, selects and contenteditable regions are editable; plain targets are not", () => {
    expect(isEditable(element(true))).toBe(true);
    expect(isEditable(element(false, true))).toBe(true);
    expect(isEditable(element(false))).toBe(false);
    expect(isEditable(null)).toBe(false);
    expect(isEditable({})).toBe(false);
  });

  test("an overlay is anything the page lists as a dialog, menu, popover or tooltip", () => {
    const seen: string[] = [];
    const root = (found: boolean) => ({
      querySelector: (selector: string) => {
        seen.push(selector);
        return found ? {} : null;
      },
    });
    expect(overlayOpen(root(true))).toBe(true);
    expect(overlayOpen(root(false))).toBe(false);
    for (const part of [
      'role="dialog"',
      'role="menu"',
      'role="tooltip"',
      "data-radix-popper-content-wrapper",
      "data-chart-tooltip",
    ]) {
      expect(seen[0]).toContain(part);
    }
  });
});

describe("desktop origin", () => {
  test("only Tauri's own origins are the desktop app", () => {
    expect(isDesktopOrigin({ protocol: "tauri:", host: "localhost" })).toBe(true);
    expect(isDesktopOrigin({ protocol: "http:", host: "tauri.localhost" })).toBe(true);
    expect(isDesktopOrigin({ protocol: "http:", host: "127.0.0.1:4310" })).toBe(false);
    expect(isDesktopOrigin({ protocol: "https:", host: "tauri.localhost" })).toBe(false);
  });
});
