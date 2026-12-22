/**
 * What the dashboard's own settings file holds (spec/ui.md, Settings; docs/operations/sidebar-settings.md): the
 * preferences, the sidebar's state and, per brain, the sidebar pages it hides, the page it opens on and, in the
 * desktop app, how far its window is zoomed. The file
 * itself is reached only through the `SettingsStore` a caller passes (`settings.tsx` gives it the two IPC commands).
 */
import {
  brainKey,
  formatHiddenPages,
  type HideablePage,
  isBrainSetting,
  type PartialPreferences,
  type PreferenceKey,
  type Preferences,
  parseBrainKey,
  parseHiddenPages,
  parsePreferences,
  parseZoom,
  SETTINGS_MAX_BYTES,
  SETTINGS_MAX_ENTRIES,
  ZOOM_DEFAULT,
} from "@lares/core";

/** One brain's local choices; an absent field means "no local choice". */
export interface BrainSettings {
  /** The built-in pages hidden from the sidebar. An empty list is a choice too: every page shown. */
  readonly hidden?: readonly HideablePage[];
  /** The route the dashboard opens on, without `#/` (`areas/health/charts`). */
  readonly start?: string;
  /** The desktop window's zoom in percent (50 to 200 in steps of 10). The UI never stores 100, but a stored 100 is kept as it is. */
  readonly zoom?: number;
}

export interface LocalSettings {
  readonly preferences: PartialPreferences;
  /** The sidebar's state on this computer (not a vault preference). */
  readonly sidebar: "expanded" | "collapsed";
  /** By brain scope. The order is not meaningful: the file is a map, and Rust returns its keys in its own order. */
  readonly brains: ReadonlyMap<string, BrainSettings>;
}

export const EMPTY_SETTINGS: LocalSettings = { preferences: {}, sidebar: "expanded", brains: new Map() };

export function parseLocalSettings(text: string): LocalSettings {
  try {
    const value = JSON.parse(text) as unknown;
    const { preferences } = parsePreferences(value);
    const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const sidebar = record["sidebar"] === "collapsed" ? "collapsed" : "expanded";
    const brains = new Map<string, BrainSettings>();
    for (const [key, raw] of Object.entries(record)) {
      const parsed = parseBrainKey(key);
      if (parsed === null || !isBrainSetting(key, raw)) continue;
      const current = brains.get(parsed.scope) ?? {};
      brains.set(
        parsed.scope,
        parsed.setting === "hide"
          ? { ...current, hidden: parseHiddenPages(raw as string) ?? [] }
          : parsed.setting === "zoom"
            ? { ...current, zoom: parseZoom(raw as string) ?? ZOOM_DEFAULT }
            : { ...current, start: raw as string },
      );
    }
    return { preferences, sidebar, brains };
  } catch {
    return EMPTY_SETTINGS;
  }
}

function entries(settings: LocalSettings): Record<string, string> {
  const result: Record<string, string> = { ...settings.preferences, sidebar: settings.sidebar };
  for (const [scope, brain] of settings.brains) {
    if (brain.hidden !== undefined) result[brainKey(scope, "hide")] = formatHiddenPages(brain.hidden);
    if (brain.start !== undefined) result[brainKey(scope, "start")] = brain.start;
    if (brain.zoom !== undefined) result[brainKey(scope, "zoom")] = String(brain.zoom);
  }
  return result;
}

export function serializeLocalSettings(settings: LocalSettings): string {
  return JSON.stringify(entries(settings));
}

/** Whether the serialized settings fit the file's limits. */
export function fits(settings: LocalSettings): boolean {
  const text = serializeLocalSettings(settings);
  return (
    new TextEncoder().encode(text).length <= SETTINGS_MAX_BYTES &&
    Object.keys(entries(settings)).length <= SETTINGS_MAX_ENTRIES
  );
}

export function brainOf(settings: LocalSettings, scope: string | null): BrainSettings {
  return scope === null ? {} : (settings.brains.get(scope) ?? {});
}

/**
 * One brain's choices after a change: a field set to `undefined` goes back to the default, and a brain with no
 * choice left has no entry. Other brains are never touched: whether the result fits the file's limits is the
 * saver's question (`fits`), and an answer of no is shown to the owner, not settled by dropping someone's choices.
 */
export function withBrain(
  settings: LocalSettings,
  scope: string,
  change: {
    readonly hidden?: readonly HideablePage[] | undefined;
    readonly start?: string | undefined;
    readonly zoom?: number | undefined;
  },
): LocalSettings {
  const current = brainOf(settings, scope);
  const hidden = "hidden" in change ? change.hidden : current.hidden;
  const start = "start" in change ? change.start : current.start;
  const zoom = "zoom" in change ? change.zoom : current.zoom;
  const brains = new Map(settings.brains);
  brains.delete(scope);
  if (hidden !== undefined || start !== undefined || zoom !== undefined)
    brains.set(scope, {
      ...(hidden !== undefined ? { hidden } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(zoom !== undefined ? { zoom } : {}),
    });
  return { ...settings, brains };
}

/**
 * One owner interaction as a delta: `apply` takes the settings as they are on disk right now and changes only
 * what the interaction chose. `targets` name those choices, so the dashboard knows which ones are unsaved.
 */
export interface SettingsChange {
  readonly targets: readonly string[];
  readonly apply: (settings: LocalSettings) => LocalSettings;
}

export function preferenceChange<K extends PreferenceKey>(key: K, value: Preferences[K] | undefined): SettingsChange {
  return {
    targets: [`preference:${key}`],
    apply: (settings) => {
      const next: Record<string, string> = { ...settings.preferences };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return { ...settings, preferences: next as PartialPreferences };
    },
  };
}

export function sidebarChange(open: boolean): SettingsChange {
  return { targets: ["sidebar"], apply: (settings) => ({ ...settings, sidebar: open ? "expanded" : "collapsed" }) };
}

export function brainChange(scope: string, change: Parameters<typeof withBrain>[2]): SettingsChange {
  const targets = [
    ...("hidden" in change ? [brainKey(scope, "hide")] : []),
    ...("start" in change ? [brainKey(scope, "start")] : []),
    ...("zoom" in change ? [brainKey(scope, "zoom")] : []),
  ];
  return { targets, apply: (settings) => withBrain(settings, scope, change) };
}

/** The settings file as the two existing IPC commands see it (`settings_read`, `settings_write`). */
export interface SettingsStore {
  readonly read: () => Promise<string>;
  readonly write: (text: string) => Promise<void>;
}

export type SaveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "read" | "full" | "write"; readonly message: string };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Saves one change at a time: the file is read again, the change is applied to what was just read and the result
 * is written back, so another session's changes (other brains, preferences this change didn't touch) survive.
 *
 * - Saves in this process never overlap: each starts when the one before it has finished.
 * - A file that can't be read is not written: nothing is known about what it holds. Malformed data is left untouched.
 * - A result over the file's limits is not written and is reported as "full". Nothing else is dropped to make
 *   room: the file is a map without a reliable order, so "the oldest brain" can't be told.
 *
 * Two processes saving within the same few milliseconds can still lose one of the two changes (read, read, write,
 * write): the file has no lock and no new IPC is added for one.
 */
export function createSettingsSaver(store: SettingsStore): (change: SettingsChange) => Promise<SaveResult> {
  let tail: Promise<unknown> = Promise.resolve();
  async function attempt(change: SettingsChange): Promise<SaveResult> {
    let text: string;
    try {
      text = await store.read();
      const raw: unknown = JSON.parse(text);
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected a settings object.");
    } catch (error) {
      return { ok: false, reason: "read", message: `The settings file couldn't be read. ${reasonOf(error)}` };
    }
    const next = change.apply(parseLocalSettings(text));
    if (!fits(next))
      return {
        ok: false,
        reason: "full",
        message: `The settings file is full (${SETTINGS_MAX_BYTES} bytes, ${SETTINGS_MAX_ENTRIES} entries): other brains' choices take the room.`,
      };
    try {
      await store.write(serializeLocalSettings(next));
    } catch (error) {
      return { ok: false, reason: "write", message: reasonOf(error) };
    }
    return { ok: true };
  }
  return (change) => {
    const run = tail
      .then(() => attempt(change))
      .catch((error: unknown): SaveResult => ({ ok: false, reason: "write", message: reasonOf(error) }));
    tail = run;
    return run;
  };
}
