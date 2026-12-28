import { describe, expect, test } from "bun:test";
import { type AppearanceDeps, DARK_QUERY, THEME_ATTRIBUTE, watchAppearance } from "../src/lib/chart-appearance.ts";

/** Stand-ins for the page: an observer and an OS colour-scheme query that the test can fire. */
function page(options: { matchMedia?: boolean } = {}) {
  const log: string[] = [];
  const attributeListeners: (() => void)[] = [];
  const mediaListeners = new Set<() => void>();
  const root = { name: "html" } as unknown as Element;
  class FakeObserver {
    constructor(private readonly callback: () => void) {
      attributeListeners.push(callback);
    }
    observe(target: Node, init?: MutationObserverInit) {
      log.push(`observe ${(target as unknown as { name: string }).name} ${JSON.stringify(init)}`);
    }
    disconnect() {
      log.push("disconnect");
      const at = attributeListeners.indexOf(this.callback);
      if (at >= 0) attributeListeners.splice(at, 1);
    }
  }
  const deps: AppearanceDeps = {
    root,
    MutationObserver: FakeObserver as unknown as AppearanceDeps["MutationObserver"],
    matchMedia: (query) => {
      log.push(`matchMedia ${query}`);
      return {
        addEventListener: (type: string, listener: unknown) => {
          log.push(`add ${type}`);
          mediaListeners.add(listener as () => void);
        },
        removeEventListener: (type: string, listener: unknown) => {
          log.push(`remove ${type}`);
          mediaListeners.delete(listener as () => void);
        },
      };
    },
  };
  const withoutMedia = { ...deps, matchMedia: undefined as unknown as AppearanceDeps["matchMedia"] };
  return {
    deps: options.matchMedia === false ? withoutMedia : deps,
    log,
    settingsChangesTheme: () => fire(attributeListeners),
    osChangesScheme: () => fire([...mediaListeners]),
    watching: () => attributeListeners.length + mediaListeners.size,
  };
}
const fire = (listeners: readonly (() => void)[]) => {
  for (const listener of [...listeners]) listener();
};

describe("when a chart has to be drawn again for new colours", () => {
  test("a change of theme in Settings (the data-theme attribute) asks for a new drawing", () => {
    const p = page();
    let drawings = 0;
    watchAppearance(p.deps, () => drawings++);
    expect(p.log).toContain(`observe html ${JSON.stringify({ attributes: true, attributeFilter: [THEME_ATTRIBUTE] })}`);
    p.settingsChangesTheme();
    p.settingsChangesTheme();
    expect(drawings).toBe(2);
  });

  test("the operating system's switch asks for one, which is what the System theme follows", () => {
    const p = page();
    let drawings = 0;
    watchAppearance(p.deps, () => drawings++);
    expect(p.log).toContain(`matchMedia ${DARK_QUERY}`);
    expect(p.log).toContain("add change");
    p.osChangesScheme();
    expect(drawings).toBe(1);
  });

  test("stopping stops both, and nothing is asked afterwards", () => {
    const p = page();
    let drawings = 0;
    const stop = watchAppearance(p.deps, () => drawings++);
    expect(p.watching()).toBe(2);
    stop();
    expect(p.watching()).toBe(0);
    expect(p.log).toContain("disconnect");
    expect(p.log).toContain("remove change");
    p.settingsChangesTheme();
    p.osChangesScheme();
    expect(drawings).toBe(0);
  });

  test("two charts watch independently", () => {
    const p = page();
    const seen: string[] = [];
    const stopFirst = watchAppearance(p.deps, () => seen.push("first"));
    watchAppearance(p.deps, () => seen.push("second"));
    stopFirst();
    p.osChangesScheme();
    p.settingsChangesTheme();
    expect(seen).toEqual(["second", "second"]);
  });

  test("without matchMedia, Settings changes are still watched", () => {
    const p = page({ matchMedia: false });
    let drawings = 0;
    const stop = watchAppearance(p.deps, () => drawings++);
    p.settingsChangesTheme();
    expect(drawings).toBe(1);
    expect(() => stop()).not.toThrow();
  });
});
