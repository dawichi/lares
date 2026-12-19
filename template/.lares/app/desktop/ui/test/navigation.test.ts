import { describe, expect, test } from "bun:test";
import { Navigation, type NavigationEnv, type Origin, STATE_KEY, safeHash } from "../src/lib/navigation.ts";

/** A browser's session history for one tab: entries with an address and a state, and a position. */
class Browser {
  readonly entries: { hash: string; state: unknown }[];
  index = 0;
  document = 0;
  time = 0;
  scrollY = 0;
  maxY = 5000;
  height = 6000;
  idle = true;
  focused: Origin | null = null;
  links = new Set<string>();
  frames: (() => void)[] = [];
  timers: { at: number; run: () => void }[] = [];
  scrolls: number[] = [];
  navigated: string[] = [];
  backs = 0;
  /** What `history.back()` does: a real browser traverses, a stuck one doesn't. */
  stuck = false;
  /** A real traversal is asynchronous: with this set, it happens at `settle()`. */
  deferred = false;
  waiting = 0;
  nav!: Navigation;

  constructor(hash = "") {
    this.entries = [{ hash, state: null }];
  }

  get hash(): string {
    return this.entries[this.index]?.hash ?? "";
  }

  get state(): unknown {
    return this.entries[this.index]?.state ?? null;
  }

  env = (): NavigationEnv => {
    const browser = this;
    return {
      history: {
        get state() {
          return browser.state;
        },
        replaceState: (data) => {
          const entry = browser.entries[browser.index];
          if (entry !== undefined) entry.state = data;
        },
        back: () => {
          browser.backs += 1;
          if (browser.stuck) return;
          if (browser.deferred) browser.waiting += 1;
          else browser.go(-1);
        },
      },
      location: {
        get hash() {
          return browser.hash;
        },
      },
      token: () => `doc${this.document}abcdef`,
      now: () => this.time,
      scrollPosition: () => ({ x: 0, y: this.scrollY }),
      scrollTo: (_x, y) => {
        this.scrollY = Math.min(y, this.maxY);
        this.scrolls.push(y);
      },
      extent: () => ({ maxY: this.maxY, height: this.height }),
      frame: (callback) => {
        this.frames.push(callback);
        return () => {
          this.frames = this.frames.filter((f) => f !== callback);
        };
      },
      later: (callback, ms) => {
        const timer = { at: this.time + ms, run: callback };
        this.timers.push(timer);
        return () => {
          this.timers = this.timers.filter((t) => t !== timer);
        };
      },
      focusIdle: () => this.idle,
      focusOrigin: (origin) => {
        if (!this.links.has(`${origin.attribute}=${origin.value}`)) return false;
        this.focused = origin;
        return true;
      },
      navigate: (hash) => {
        this.navigated.push(hash);
        this.push(hash);
      },
    };
  };

  /** Loads the page in a fresh document (first load, reload, or a traversal across documents). */
  load(): Navigation {
    this.document += 1;
    this.nav = new Navigation(this.env());
    this.nav.start();
    return this.nav;
  }

  /** A link or `location.hash = ...`: a new entry; both popstate and hashchange fire. */
  push(hash: string): void {
    if (hash === this.hash) {
      // The same address replaces the entry and drops its state.
      const entry = this.entries[this.index];
      if (entry !== undefined) entry.state = null;
      return;
    }
    this.entries.splice(this.index + 1, this.entries.length, { hash, state: null });
    this.index += 1;
    this.fire();
  }

  go(delta: number): void {
    const next = this.index + delta;
    if (next < 0 || next >= this.entries.length) return;
    this.index = next;
    this.fire();
  }

  private fire(): void {
    // The browsers differ in the order and count of events: the navigation must not care.
    this.nav.sync();
    this.nav.sync();
  }

  settle(): void {
    for (; this.waiting > 0; this.waiting--) this.go(-1);
  }

  runFrames(count: number): void {
    for (let i = 0; i < count; i++) {
      const pending = this.frames;
      this.frames = [];
      this.time += 16;
      for (const frame of pending) frame();
    }
  }

  advance(ms: number): void {
    this.time += ms;
    for (const timer of this.timers.filter((t) => t.at <= this.time)) {
      this.timers = this.timers.filter((t) => t !== timer);
      timer.run();
    }
  }
}

const canonical = (hash: string) => (hash === "" || hash === "#/" ? "#/daily" : hash);
const previousOf = (browser: Browser) => browser.nav.contextual(canonical)?.hash;

describe("a visit's previous page", () => {
  test("a detail page opened from a page knows where it came from", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    expect(previousOf(browser)).toBeUndefined();
    browser.push("#/views/car-costs");
    expect(previousOf(browser)).toBe("#/agenda");
    browser.push("#/areas/car/costs");
    expect(previousOf(browser)).toBe("#/views/car-costs");
  });

  test("a deep link, and a reload, have no verified previous page", () => {
    const browser = new Browser("#/views/car-costs");
    browser.load();
    expect(previousOf(browser)).toBeUndefined();
    browser.push("#/areas/car");
    browser.push("#/notes/areas/car/status.md");
    expect(previousOf(browser)).toBe("#/areas/car");
    // Reload: a new document sees an id of the earlier one, which proves nothing.
    browser.load();
    expect(previousOf(browser)).toBeUndefined();
    // Moving on after the reload is verified again.
    browser.push("#/areas/car");
    expect(previousOf(browser)).toBe("#/notes/areas/car/status.md");
  });

  test("the custom home and its address are one page", () => {
    const browser = new Browser("");
    browser.load();
    browser.push("#/views/x");
    expect(previousOf(browser)).toBe("");
    expect(canonical(previousOf(browser) ?? "")).toBe("#/daily");
    // Opening the page already shown (home as `#/daily`) from the detail page is a different entry, but the
    // previous page must differ from the current one to be offered.
    const same = new Browser("#/daily");
    same.load();
    same.push("");
    expect(same.nav.contextual(canonical)).toBeNull();
  });

  test("repeated back and forward keep each entry's previous page", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/areas/car");
    browser.push("#/notes/areas/car/status.md");
    for (let i = 0; i < 3; i++) {
      browser.go(-1);
      expect(previousOf(browser)).toBe("#/agenda");
      browser.go(-1);
      expect(previousOf(browser)).toBeUndefined();
      browser.go(1);
      browser.go(1);
      expect(previousOf(browser)).toBe("#/areas/car");
    }
  });

  test("branching: a new page after going back has the page it was opened from, not the discarded one", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/areas/car");
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.push("#/notes/areas/car/status.md");
    expect(previousOf(browser)).toBe("#/areas/car");
    browser.go(-1);
    expect(previousOf(browser)).toBe("#/agenda");
  });

  test("a link to the page already shown keeps the entry and its previous page", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/views/car-costs");
    browser.push("#/views/car-costs");
    expect(browser.entries).toHaveLength(2);
    expect(browser.state).toBeNull();
    // The state was dropped by the browser; the next sync gives the entry its id back.
    browser.nav.sync();
    expect(previousOf(browser)).toBe("#/agenda");
    expect(browser.state).toEqual({ [STATE_KEY]: expect.any(String) });
  });

  test("an entry this document never stamped is not trusted", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/areas/car");
    // Another document's id (an old entry reached after a reload).
    const old = browser.entries[browser.index];
    if (old !== undefined) old.state = { [STATE_KEY]: "other0000000.4" };
    browser.nav.sync();
    browser.push("#/notes/areas/car/status.md");
    browser.go(-1);
    expect(previousOf(browser)).toBeUndefined();
  });

  test("a page never reads as coming from itself", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.entries.splice(1, 0, { hash: "#/areas/car", state: null });
    browser.go(1);
    expect(browser.nav.contextual(canonical)).toBeNull();
  });

  test("an access token in the first address is never kept", () => {
    expect(safeHash(`#token=${"a".repeat(64)}`)).toBe("");
    expect(safeHash("#/areas")).toBe("#/areas");
    const browser = new Browser(`#token=${"a".repeat(64)}`);
    browser.load();
    browser.push("#/areas");
    expect(previousOf(browser)).toBe("");
  });
});

describe("history state", () => {
  test("the id sits next to the state that was already there and changes no address", () => {
    const browser = new Browser("#/agenda");
    const first = browser.entries[0];
    if (first !== undefined) first.state = { other: 1 };
    browser.load();
    expect(browser.state).toEqual({ other: 1, [STATE_KEY]: expect.stringMatching(/^[a-z0-9]+\.\d+$/) });
    expect(browser.hash).toBe("#/agenda");
  });

  test("ids are unique per entry and per document, and opaque", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/areas");
    browser.push("#/views");
    const ids = browser.entries.map((e) => (e.state as Record<string, string>)[STATE_KEY]);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).not.toContain("agenda");
    const second = new Browser("#/agenda");
    second.document = 7;
    second.load();
    const other = (second.entries[0]?.state ?? {}) as Record<string, string>;
    expect(other[STATE_KEY]).not.toBe(ids[0] ?? "");
  });

  test("a state the page doesn't own is left alone, and Back stays on the fixed parent", () => {
    const browser = new Browser("#/agenda");
    const first = browser.entries[0];
    if (first !== undefined) first.state = "owned by someone else";
    browser.load();
    browser.push("#/areas/car");
    expect(first?.state).toBe("owned by someone else");
    expect(previousOf(browser)).toBeUndefined();
  });

  test("a browser that refuses to change the state still works, unverified", () => {
    const browser = new Browser("#/agenda");
    const env = browser.env();
    browser.nav = new Navigation({
      ...env,
      history: {
        get state() {
          return browser.state;
        },
        replaceState: () => {
          throw new Error("refused");
        },
        back: () => env.history.back(),
      },
    });
    browser.nav.start();
    browser.push("#/areas/car");
    expect(previousOf(browser)).toBeUndefined();
  });
});

describe("Back", () => {
  test("a plain click goes back in the history, once", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/views/car-costs");
    browser.deferred = true;
    expect(browser.nav.back(canonical)).toBe(true);
    expect(browser.nav.back(canonical)).toBe(true);
    browser.settle();
    browser.deferred = false;
    expect(browser.backs).toBe(1);
    expect(browser.hash).toBe("#/agenda");
    // After arriving, a later click works again.
    browser.push("#/views/car-costs");
    expect(browser.nav.back(canonical)).toBe(true);
    expect(browser.backs).toBe(2);
  });

  test("with no verified previous page the link's own address is left to work", () => {
    const browser = new Browser("#/views/car-costs");
    browser.load();
    expect(browser.nav.back(canonical)).toBe(false);
    expect(browser.backs).toBe(0);
  });

  test("it never leaves the app: the history is only walked when the previous page is in it", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.load();
    expect(browser.nav.back(canonical)).toBe(false);
    expect(browser.backs).toBe(0);
  });

  test("if the browser doesn't move, the same page is shown by address", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/views/car-costs");
    browser.stuck = true;
    browser.nav.back(canonical);
    browser.advance(299);
    expect(browser.navigated).toEqual([]);
    browser.advance(2);
    expect(browser.navigated).toEqual(["#/agenda"]);
    browser.stuck = false;
  });

  test("when the browser moves, no fallback happens", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.push("#/views/car-costs");
    browser.nav.back(canonical);
    browser.advance(1000);
    expect(browser.navigated).toEqual([]);
    expect(browser.hash).toBe("#/agenda");
  });

  test("readers are told when the answer may have changed", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    const seen: number[] = [];
    const stop = browser.nav.subscribe(() => seen.push(browser.nav.version()));
    browser.push("#/areas");
    browser.nav.refresh();
    stop();
    browser.push("#/views");
    expect(seen.length).toBe(2);
    expect(new Set(seen).size).toBe(2);
  });
});

describe("scroll", () => {
  test("a new page starts at the top", () => {
    const browser = new Browser("#/agenda");
    browser.load();
    browser.scrollY = 800;
    browser.push("#/views/car-costs");
    expect(browser.scrollY).toBe(0);
  });

  test("going back restores the position the page was left at, also after repeated traversals", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.scrollY = 1200;
    browser.push("#/views/car-costs");
    browser.scrollY = 300;
    browser.go(-1);
    browser.runFrames(1);
    expect(browser.scrollY).toBe(1200);
    browser.go(1);
    browser.runFrames(1);
    expect(browser.scrollY).toBe(300);
    browser.go(-1);
    browser.runFrames(1);
    expect(browser.scrollY).toBe(1200);
  });

  test("it waits for content that loads later, and keeps the position while the page grows", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.scrollY = 1500;
    browser.push("#/views/car-costs");
    browser.maxY = 100;
    browser.height = 700;
    browser.go(-1);
    browser.scrollY = 0;
    browser.runFrames(3);
    // Too short to place the position yet: nothing is jumped to the bottom.
    expect(browser.scrollY).toBe(0);
    browser.maxY = 1800;
    browser.height = 2600;
    browser.runFrames(1);
    expect(browser.scrollY).toBe(1500);
    // Charts load: the height changes, the position holds, and the restore keeps watching.
    browser.scrollY = 1490;
    browser.height = 3200;
    browser.runFrames(1);
    expect(browser.scrollY).toBe(1500);
  });

  test("the reader's own scrolling ends the restore", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.scrollY = 1200;
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.runFrames(1);
    browser.nav.interrupt();
    browser.scrollY = 700;
    browser.runFrames(5);
    expect(browser.scrollY).toBe(700);
  });

  test("a restore gives up after its time limit, and stops once settled", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.scrollY = 9000;
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.maxY = 100;
    browser.runFrames(400);
    expect(browser.frames).toHaveLength(0);

    const settled = new Browser("#/areas/car");
    settled.load();
    settled.scrollY = 200;
    settled.push("#/views/car-costs");
    settled.go(-1);
    settled.runFrames(60);
    expect(settled.frames).toHaveLength(0);
    expect(settled.scrollY).toBe(200);
  });

  test("leaving a page before its position was restored keeps the position being restored", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.scrollY = 1500;
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.scrollY = 0;
    browser.push("#/notes/areas/car/status.md");
    browser.go(-1);
    browser.runFrames(1);
    expect(browser.scrollY).toBe(1500);
  });
});

describe("focus", () => {
  const expand: Origin = { attribute: "data-expand-view", value: "car-costs" };
  const key = `${expand.attribute}=${expand.value}`;

  test("returning focuses the link the page was left through", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.nav.noteClick(expand);
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.links.add(key);
    browser.runFrames(1);
    expect(browser.focused).toEqual(expand);
  });

  test("it waits for the link to be on the page", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.nav.noteClick(expand);
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.runFrames(3);
    expect(browser.focused).toBeNull();
    browser.links.add(key);
    browser.runFrames(1);
    expect(browser.focused).toEqual(expand);
  });

  test("it never takes focus from something else", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.nav.noteClick(expand);
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.links.add(key);
    browser.idle = false;
    browser.runFrames(10);
    expect(browser.focused).toBeNull();
  });

  test("a click that led nowhere isn't the way out of a later page", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.nav.noteClick(expand);
    browser.advance(5000);
    browser.time += 5000;
    browser.push("#/views/other");
    browser.go(-1);
    browser.links.add(key);
    browser.runFrames(3);
    expect(browser.focused).toBeNull();
  });

  test("the link is forgotten once the page is left another way", () => {
    const browser = new Browser("#/areas/car");
    browser.load();
    browser.nav.noteClick(expand);
    browser.push("#/views/car-costs");
    browser.go(-1);
    browser.links.add(key);
    browser.runFrames(1);
    browser.focused = null;
    browser.push("#/views/other");
    browser.go(-1);
    browser.runFrames(1);
    expect(browser.focused).toBeNull();
  });
});

test("reselecting a sidebar page cannot reverse its Back target", () => {
  const b = new Browser("#/daily");
  b.load();
  b.push("#/areas");
  b.push("#/areas");
  expect(b.state).toBeNull();
  b.nav.noteClick(null);
  b.push("#/views");
  b.nav.back(canonical);
  expect(b.hash).toBe("#/areas");
  expect(previousOf(b)).toBe("#/daily");
  b.push("#/areas");
  b.nav.back(canonical);
  expect(b.hash).toBe("#/daily");
  b.go(1);
  expect(previousOf(b)).toBe("#/daily");
});
