import { describe, expect, test } from "bun:test";
import { brainKey, isBrainSetting, SETTINGS_MAX_BYTES, SETTINGS_MAX_ENTRIES } from "@lares/core";
import {
  brainChange,
  brainOf,
  createSettingsSaver,
  EMPTY_SETTINGS,
  fits,
  type LocalSettings,
  parseLocalSettings,
  preferenceChange,
  type SettingsStore,
  serializeLocalSettings,
  sidebarChange,
  withBrain,
} from "../src/lib/local-settings.ts";

const A = "0123456789abcdef";
const B = "fedcba9876543210";

const scope = (n: number) => n.toString(16).padStart(16, "0");
const bytes = (settings: LocalSettings) => new TextEncoder().encode(serializeLocalSettings(settings)).length;
const entries = (settings: LocalSettings) => Object.keys(JSON.parse(serializeLocalSettings(settings)) as object).length;

describe("reading the settings file", () => {
  test("the existing preferences and sidebar state are kept as they were", () => {
    const text = '{"theme":"dark","agenda_range":"90","sidebar":"collapsed"}';
    const settings = parseLocalSettings(text);
    expect(settings.preferences).toEqual({ theme: "dark", agenda_range: "90" });
    expect(settings.sidebar).toBe("collapsed");
    expect(settings.brains.size).toBe(0);
    expect(serializeLocalSettings(settings)).toBe('{"theme":"dark","agenda_range":"90","sidebar":"collapsed"}');
  });

  test("per-brain entries are read by scope, and written back in the same order", () => {
    const text = `{"sidebar":"expanded","b.${A}.hide":"agenda,views","b.${B}.start":"areas/health/charts","b.${A}.start":"daily"}`;
    const settings = parseLocalSettings(text);
    expect([...settings.brains.keys()]).toEqual([A, B]);
    expect(brainOf(settings, A)).toEqual({ hidden: ["agenda", "views"], start: "daily" });
    expect(brainOf(settings, B)).toEqual({ start: "areas/health/charts" });
    expect(JSON.parse(serializeLocalSettings(settings))).toEqual(JSON.parse(text));
  });

  test("an empty hide list is a choice, kept as none", () => {
    const settings = parseLocalSettings(`{"b.${A}.hide":"none"}`);
    expect(brainOf(settings, A).hidden).toEqual([]);
    expect(serializeLocalSettings(settings)).toContain(`"b.${A}.hide":"none"`);
  });

  test("entries that break the rules are ignored, the rest is kept", () => {
    const settings = parseLocalSettings(
      `{"theme":"dark","b.${A}.hide":"settings","b.${A}.start":"notes/x","b.${B}.hide":"daily","b.nope.hide":"none","other":"x"}`,
    );
    expect(settings.preferences).toEqual({ theme: "dark" });
    expect(brainOf(settings, A)).toEqual({});
    expect(brainOf(settings, B)).toEqual({ hidden: ["daily"] });
    expect(settings.brains.size).toBe(1);
  });

  test("text that is not an object, or not JSON, is empty settings", () => {
    expect(parseLocalSettings("nope")).toBe(EMPTY_SETTINGS);
    expect(parseLocalSettings("[]").brains.size).toBe(0);
    expect(parseLocalSettings("null").brains.size).toBe(0);
  });

  test("no scope, no choices", () => {
    expect(brainOf(EMPTY_SETTINGS, null)).toEqual({});
  });
});

describe("changing one brain", () => {
  test("sets and clears each choice on its own", () => {
    let settings = withBrain(EMPTY_SETTINGS, A, { hidden: ["views"] });
    settings = withBrain(settings, A, { start: "agenda" });
    expect(brainOf(settings, A)).toEqual({ hidden: ["views"], start: "agenda" });
    settings = withBrain(settings, A, { hidden: undefined });
    expect(brainOf(settings, A)).toEqual({ start: "agenda" });
    settings = withBrain(settings, A, { start: undefined });
    expect(settings.brains.size).toBe(0);
    expect(serializeLocalSettings(settings)).toBe('{"sidebar":"expanded"}');
  });

  test("an empty list is kept as a choice: it shows every page the brain hides", () => {
    const settings = withBrain(EMPTY_SETTINGS, A, { hidden: [] });
    expect(brainOf(settings, A).hidden).toEqual([]);
  });

  test("another brain's choices and the preferences are untouched", () => {
    const before = parseLocalSettings(`{"theme":"light","b.${B}.hide":"data","b.${B}.start":"issues"}`);
    const after = withBrain(before, A, { hidden: ["daily"] });
    expect(brainOf(after, B)).toEqual(brainOf(before, B));
    expect(after.preferences).toEqual(before.preferences);
    expect(brainOf(after, A)).toEqual({ hidden: ["daily"] });
  });

  test("restoring defaults removes only that brain", () => {
    const before = parseLocalSettings(`{"b.${A}.hide":"daily","b.${A}.start":"areas","b.${B}.start":"issues"}`);
    const after = withBrain(before, A, { hidden: undefined, start: undefined });
    expect([...after.brains.keys()]).toEqual([B]);
  });
});

describe("the file's limits", () => {
  const ROUTE = `areas/${"a".repeat(64)}/${"b".repeat(64)}`;
  const ALL = ["daily", "agenda", "views", "areas", "budget", "knowledge", "data", "issues", "changes"] as const;

  function many(count: number): LocalSettings {
    let settings = EMPTY_SETTINGS;
    for (let i = 0; i < count; i++) settings = withBrain(settings, scope(i), { hidden: [...ALL], start: ROUTE });
    return settings;
  }

  test("changing a brain never drops another one, even past the limits", () => {
    const settings = many(60);
    expect(settings.brains.size).toBe(60);
    expect(fits(settings)).toBe(false);
    expect(brainOf(settings, scope(0))).toEqual({ hidden: [...ALL], start: ROUTE });
  });

  test("fits tells the size and the entry count apart from nothing to check", () => {
    expect(fits(EMPTY_SETTINGS)).toBe(true);
    expect(fits(many(2))).toBe(true);
    expect(bytes(many(2))).toBeLessThanOrEqual(SETTINGS_MAX_BYTES);
    let entryHeavy = EMPTY_SETTINGS;
    for (let i = 0; i < SETTINGS_MAX_ENTRIES; i++) entryHeavy = withBrain(entryHeavy, scope(i), { start: "daily" });
    expect(entries(entryHeavy)).toBeGreaterThan(SETTINGS_MAX_ENTRIES);
    expect(fits(entryHeavy)).toBe(false);
  });

  test("every entry written still passes the shared rules", () => {
    const text = serializeLocalSettings(many(3));
    for (const [key, value] of Object.entries(JSON.parse(text) as Record<string, string>)) {
      if (key.startsWith("b.")) expect(isBrainSetting(key, value)).toBe(true);
    }
    expect(brainKey(A, "hide")).toBe(`b.${A}.hide`);
  });
});

/** A settings file in memory, with the writes it was given and optional failures. */
function fakeStore(initial: string) {
  const state = {
    text: initial,
    writes: [] as string[],
    readError: null as Error | null,
    writeError: null as Error | null,
  };
  const store: SettingsStore = {
    read: async () => {
      if (state.readError !== null) throw state.readError;
      return state.text;
    },
    write: async (text) => {
      if (state.writeError !== null) throw state.writeError;
      state.writes.push(text);
      state.text = text;
    },
  };
  return { state, store };
}

const stored = (state: { text: string }) => JSON.parse(state.text) as Record<string, string>;

describe("saving a change", () => {
  test("two sessions in turn: each keeps what the other saved", async () => {
    const { state, store } = fakeStore(`{"theme":"light","sidebar":"expanded","b.${B}.start":"issues"}`);
    // Two dashboards started from the same file: both hold the same stale copy.
    const first = createSettingsSaver(store);
    const second = createSettingsSaver(store);
    await first(brainChange(A, { hidden: ["agenda"] }));
    await second(preferenceChange("density", "compact"));
    await first(sidebarChange(false));
    await second(brainChange(A, { start: "areas" }));
    expect(stored(state)).toEqual({
      theme: "light",
      density: "compact",
      sidebar: "collapsed",
      [`b.${B}.start`]: "issues",
      [`b.${A}.hide`]: "agenda",
      [`b.${A}.start`]: "areas",
    });
  });

  test("a change touches only what it names: a preference changed elsewhere stays", async () => {
    const { state, store } = fakeStore('{"theme":"dark","agenda_range":"90","sidebar":"expanded"}');
    const save = createSettingsSaver(store);
    await save(preferenceChange("theme", "light"));
    expect(stored(state)).toEqual({ theme: "light", agenda_range: "90", sidebar: "expanded" });
    await save(preferenceChange("theme", undefined));
    expect(stored(state)).toEqual({ agenda_range: "90", sidebar: "expanded" });
  });

  test("restoring defaults forgets only this brain, on what the file holds now", async () => {
    const { state, store } = fakeStore(
      `{"b.${A}.hide":"daily","b.${A}.start":"areas","b.${B}.hide":"data","sidebar":"collapsed"}`,
    );
    const result = await createSettingsSaver(store)(brainChange(A, { hidden: undefined, start: undefined }));
    expect(result).toEqual({ ok: true });
    expect(stored(state)).toEqual({ [`b.${B}.hide`]: "data", sidebar: "collapsed" });
  });

  test("changes made together are saved one after the other, none lost", async () => {
    const { state, store } = fakeStore("{}");
    const slow: SettingsStore = {
      read: async () => {
        await Promise.resolve();
        return store.read();
      },
      write: async (text) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return store.write(text);
      },
    };
    const save = createSettingsSaver(slow);
    const results = await Promise.all([
      save(preferenceChange("theme", "dark")),
      save(brainChange(A, { hidden: ["views"] })),
      save(preferenceChange("density", "compact")),
      save(brainChange(B, { start: "agenda" })),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(state.writes).toHaveLength(4);
    expect(stored(state)).toEqual({
      theme: "dark",
      density: "compact",
      sidebar: "expanded",
      [`b.${A}.hide`]: "views",
      [`b.${B}.start`]: "agenda",
    });
  });

  test("a file that can't be read is not written", async () => {
    const { state, store } = fakeStore(`{"b.${B}.start":"issues"}`);
    state.readError = new Error("denied");
    const result = await createSettingsSaver(store)(brainChange(A, { start: "daily" }));
    expect(result).toMatchObject({ ok: false, reason: "read" });
    expect(state.writes).toHaveLength(0);
    // The next change, once the file can be read, builds on what is there.
    state.readError = null;
    expect(await createSettingsSaver(store)(sidebarChange(false))).toEqual({ ok: true });
    expect(stored(state)).toEqual({ sidebar: "collapsed", [`b.${B}.start`]: "issues" });
  });

  test("a failed write is reported, and the next save still works", async () => {
    const { state, store } = fakeStore("{}");
    const save = createSettingsSaver(store);
    state.writeError = new Error("disk full");
    expect(await save(preferenceChange("theme", "dark"))).toEqual({ ok: false, reason: "write", message: "disk full" });
    state.writeError = null;
    expect(await save(preferenceChange("density", "compact"))).toEqual({ ok: true });
    expect(stored(state)).toEqual({ density: "compact", sidebar: "expanded" });
  });

  test("preserve malformed files and discard invalid entries in valid objects", async () => {
    for (const text of ["not json", "[]", "null", ""]) {
      const { state, store } = fakeStore(text);
      expect(await createSettingsSaver(store)(preferenceChange("theme", "dark"))).toMatchObject({
        ok: false,
        reason: "read",
      });
      expect(state.text).toBe(text);
    }
    const { state, store } = fakeStore(`{"theme":"neon","b.${A}.hide":"settings","b.${B}.hide":"daily","other":"x"}`);
    await createSettingsSaver(store)(sidebarChange(false));
    expect(stored(state)).toEqual({ sidebar: "collapsed", [`b.${B}.hide`]: "daily" });
  });

  test("no room: the change isn't saved, and no other brain's choices are dropped", async () => {
    const route = `areas/${"a".repeat(64)}/${"b".repeat(64)}`;
    const held: Record<string, string> = {};
    for (let i = 0; JSON.stringify(held).length < 3920; i++) {
      if (i < 2) held[`b.${scope(i)}.hide`] = "daily";
      held[`b.${scope(i)}.start`] = route;
    }
    const text = JSON.stringify(held);
    expect(Object.keys(held).length).toBeLessThan(SETTINGS_MAX_ENTRIES);
    const { state, store } = fakeStore(text);
    const save = createSettingsSaver(store);
    const result = await save(brainChange(scope(99), { start: route }));
    expect(result).toMatchObject({ ok: false, reason: "full" });
    expect(state.writes).toHaveLength(0);
    expect(state.text).toBe(text);
    // A change that makes room still fits: this brain's own entries can be forgotten.
    expect(await save(brainChange(scope(0), { hidden: undefined, start: undefined }))).toEqual({ ok: true });
    expect(Object.keys(stored(state))).not.toContain(`b.${scope(0)}.hide`);
    expect(Object.keys(stored(state))).toContain(`b.${scope(1)}.hide`);
  });

  test("too many entries is the same failure", async () => {
    const held = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`b.${scope(i)}.start`, "daily"]));
    const { state, store } = fakeStore(JSON.stringify(held));
    const result = await createSettingsSaver(store)(preferenceChange("theme", "dark"));
    expect(result).toMatchObject({ ok: false, reason: "full" });
    expect(state.writes).toHaveLength(0);
  });

  test("a change names the choices it makes", () => {
    expect(preferenceChange("theme", "dark").targets).toEqual(["preference:theme"]);
    expect(sidebarChange(true).targets).toEqual(["sidebar"]);
    expect(brainChange(A, { hidden: ["views"] }).targets).toEqual([`b.${A}.hide`]);
    expect(brainChange(A, { hidden: undefined, start: undefined }).targets).toEqual([`b.${A}.hide`, `b.${A}.start`]);
  });
});

describe("a brain's zoom", () => {
  test("is read by scope beside the other choices, and written back in the same order", () => {
    const text = `{"theme":"dark","b.${A}.hide":"agenda","b.${A}.zoom":"130","b.${B}.zoom":"60","b.${A}.start":"daily","sidebar":"collapsed"}`;
    const settings = parseLocalSettings(text);
    expect(brainOf(settings, A)).toEqual({ hidden: ["agenda"], start: "daily", zoom: 130 });
    expect(brainOf(settings, B)).toEqual({ zoom: 60 });
    expect(JSON.parse(serializeLocalSettings(settings))).toEqual(JSON.parse(text));
  });

  test("a value outside the grammar is ignored, and the brain's other choices are kept", () => {
    for (const bad of ["40", "210", "125", "100%", "050", "+90", "", "large"]) {
      const settings = parseLocalSettings(`{"b.${A}.hide":"daily","b.${A}.zoom":"${bad}"}`);
      expect(brainOf(settings, A)).toEqual({ hidden: ["daily"] });
    }
    expect(brainOf(parseLocalSettings(`{"b.${A}.zoom":130}`), A)).toEqual({});
    expect(brainOf(parseLocalSettings(`{"zoom":"130"}`), A)).toEqual({});
  });

  test("a stored 100 is read as it is, and kept by an edit that doesn't touch it", () => {
    const settings = parseLocalSettings(`{"b.${A}.zoom":"100"}`);
    expect(brainOf(settings, A)).toEqual({ zoom: 100 });
    expect(JSON.parse(serializeLocalSettings(withBrain(settings, A, { hidden: ["views"] })))).toMatchObject({
      [`b.${A}.zoom`]: "100",
    });
  });

  test("a zoom change keeps the brain's other choices, and every other brain", () => {
    const before = parseLocalSettings(
      `{"theme":"dark","b.${A}.hide":"daily","b.${A}.start":"agenda","b.${B}.zoom":"70"}`,
    );
    const after = withBrain(before, A, { zoom: 150 });
    expect(brainOf(after, A)).toEqual({ hidden: ["daily"], start: "agenda", zoom: 150 });
    expect(brainOf(after, B)).toEqual({ zoom: 70 });
    expect(after.preferences).toEqual(before.preferences);
  });

  test("changing the sidebar or the start page, or restoring those defaults, keeps the zoom", () => {
    let settings = withBrain(EMPTY_SETTINGS, A, { zoom: 120 });
    settings = withBrain(settings, A, { hidden: ["views"] });
    settings = withBrain(settings, A, { start: "agenda" });
    expect(brainOf(settings, A)).toEqual({ hidden: ["views"], start: "agenda", zoom: 120 });
    settings = withBrain(settings, A, { hidden: undefined, start: undefined });
    expect(brainOf(settings, A)).toEqual({ zoom: 120 });
    expect(serializeLocalSettings(settings)).toContain(`"b.${A}.zoom":"120"`);
  });

  test("going back to the default removes the entry, and a brain with nothing left has none", () => {
    let settings = withBrain(EMPTY_SETTINGS, A, { zoom: 120, start: "agenda" });
    settings = withBrain(settings, A, { zoom: undefined });
    expect(brainOf(settings, A)).toEqual({ start: "agenda" });
    settings = withBrain(settings, A, { start: undefined });
    expect(settings.brains.size).toBe(0);
    expect(serializeLocalSettings(withBrain(withBrain(EMPTY_SETTINGS, A, { zoom: 80 }), A, { zoom: undefined }))).toBe(
      '{"sidebar":"expanded"}',
    );
  });

  test("every step of the range is written as an entry the shared rules accept", () => {
    for (let percent = 50; percent <= 200; percent += 10) {
      const text = serializeLocalSettings(withBrain(EMPTY_SETTINGS, A, { zoom: percent }));
      expect(
        isBrainSetting(brainKey(A, "zoom"), (JSON.parse(text) as Record<string, string>)[brainKey(A, "zoom")]),
      ).toBe(true);
      expect(fits(parseLocalSettings(text))).toBe(true);
    }
  });

  test("a change names the key it makes", () => {
    expect(brainChange(A, { zoom: 120 }).targets).toEqual([`b.${A}.zoom`]);
    expect(brainChange(A, { zoom: undefined }).targets).toEqual([`b.${A}.zoom`]);
  });
});

describe("saving a zoom", () => {
  test("saves 130 for this brain and nothing else in the file changes", async () => {
    const original = `{"theme":"dark","agenda_range":"90","sidebar":"collapsed","b.${A}.hide":"agenda","b.${A}.start":"daily","b.${B}.zoom":"60"}`;
    const { state, store } = fakeStore(original);
    expect(await createSettingsSaver(store)(brainChange(A, { zoom: 130 }))).toEqual({ ok: true });
    expect(stored(state)).toEqual({ ...JSON.parse(original), [`b.${A}.zoom`]: "130" });
  });

  test("the default is saved as no entry, and the other keys stay", async () => {
    const { state, store } = fakeStore(`{"theme":"dark","sidebar":"expanded","b.${A}.zoom":"130","b.${B}.zoom":"60"}`);
    expect(await createSettingsSaver(store)(brainChange(A, { zoom: undefined }))).toEqual({ ok: true });
    expect(stored(state)).toEqual({ theme: "dark", sidebar: "expanded", [`b.${B}.zoom`]: "60" });
  });

  test("other edits keep every brain's zoom, even one this dashboard never changed", async () => {
    const { state, store } = fakeStore(`{"b.${A}.zoom":"130","b.${B}.zoom":"60"}`);
    const save = createSettingsSaver(store);
    await save(preferenceChange("theme", "dark"));
    await save(sidebarChange(false));
    await save(brainChange(A, { hidden: ["views"] }));
    await save(brainChange(B, { start: "issues" }));
    await save(brainChange(A, { hidden: undefined, start: undefined }));
    expect(stored(state)).toEqual({
      theme: "dark",
      sidebar: "collapsed",
      [`b.${A}.zoom`]: "130",
      [`b.${B}.zoom`]: "60",
      [`b.${B}.start`]: "issues",
    });
  });

  test("quick zoom saves queued with other edits all land, in order", async () => {
    const { state, store } = fakeStore("{}");
    const slow: SettingsStore = {
      read: async () => {
        await Promise.resolve();
        return store.read();
      },
      write: async (text) => {
        await new Promise((resolve) => setTimeout(resolve, 3));
        return store.write(text);
      },
    };
    const save = createSettingsSaver(slow);
    await Promise.all([
      save(brainChange(A, { zoom: 110 })),
      save(preferenceChange("theme", "dark")),
      save(brainChange(A, { zoom: 120 })),
      save(brainChange(A, { hidden: ["views"] })),
      save(brainChange(A, { zoom: 130 })),
    ]);
    expect(state.writes).toHaveLength(5);
    expect(stored(state)).toMatchObject({ theme: "dark", [`b.${A}.hide`]: "views", [`b.${A}.zoom`]: "130" });
  });

  test("an unreadable file, a failed write and a full file are failures that leave the file as it was", async () => {
    const full = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`b.${scope(i + 1)}.start`, "daily"]));
    const { state, store } = fakeStore(JSON.stringify(full));
    const save = createSettingsSaver(store);
    // Full: the zoom would be the 33rd entry.
    expect(await save(brainChange(A, { zoom: 120 }))).toMatchObject({ ok: false, reason: "full" });
    state.text = `{"b.${A}.zoom":"110"}`;
    state.readError = new Error("denied");
    expect(await save(brainChange(A, { zoom: 120 }))).toMatchObject({ ok: false, reason: "read" });
    state.readError = null;
    state.writeError = new Error("disk full");
    expect(await save(brainChange(A, { zoom: 120 }))).toEqual({ ok: false, reason: "write", message: "disk full" });
    expect(state.writes).toHaveLength(0);
    expect(state.text).toBe(`{"b.${A}.zoom":"110"}`);
  });
});
