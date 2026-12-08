/**
 * Dashboard preferences (spec/ui.md, Settings): quick UI choices such as the theme or the date format.
 *
 * Two places can hold them, and the dashboard writes to neither inside the vault:
 * - the app's own settings file, outside the vault (the desktop app's config folder, or the same file for
 *   `lares serve`), written when the user changes a setting;
 * - `.lares/manifest.yaml` `dashboard.preferences`, versioned with the vault. The dashboard only reads it; the
 *   Settings page gives a prompt for the user's agent to write it.
 * A local choice wins over the vault's, which wins over the built-in default. Pure.
 */

export const PREFERENCES = {
  theme: { label: "Theme", values: ["system", "light", "dark"], fallback: "system" },
  density: { label: "Density", values: ["comfortable", "compact"], fallback: "comfortable" },
  date_format: { label: "Date format", values: ["iso", "day-month", "month-day"], fallback: "iso" },
  week_start: { label: "First day of the week", values: ["monday", "sunday"], fallback: "monday" },
  agenda_view: { label: "Agenda view", values: ["list", "board", "calendar"], fallback: "list" },
  agenda_range: { label: "Agenda range (days)", values: ["7", "30", "90"], fallback: "30" },
  source_references: { label: "Source references", values: ["hidden", "shown"], fallback: "hidden" },
} as const satisfies Record<string, { label: string; values: readonly string[]; fallback: string }>;

export type PreferenceKey = keyof typeof PREFERENCES;
export type Preferences = { readonly [K in PreferenceKey]: (typeof PREFERENCES)[K]["values"][number] };
export type PartialPreferences = { readonly [K in PreferenceKey]?: Preferences[K] };

export const PREFERENCE_KEYS = Object.keys(PREFERENCES) as PreferenceKey[];

export const DEFAULT_PREFERENCES: Preferences = Object.fromEntries(
  PREFERENCE_KEYS.map((key) => [key, PREFERENCES[key].fallback]),
) as unknown as Preferences;

/** Where the vault keeps its preferences: the path named in prompts. */
export const VAULT_PREFERENCES_PATH = ".lares/manifest.yaml";

export function isPreferenceValue<K extends PreferenceKey>(key: K, value: unknown): value is Preferences[K] {
  return typeof value === "string" && (PREFERENCES[key].values as readonly string[]).includes(value);
}

/**
 * Known keys with valid values from any mapping; everything else is listed in `ignored`. Numbers are accepted
 * as their text (YAML reads `agenda_range: 30` as a number).
 */
export function parsePreferences(value: unknown): { preferences: PartialPreferences; ignored: string[] } {
  const preferences: Record<string, string> = {};
  const ignored: string[] = [];
  if (value === null || value === undefined) return { preferences, ignored };
  if (typeof value !== "object" || Array.isArray(value)) return { preferences, ignored: ["(not a mapping)"] };
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const text = typeof raw === "number" ? String(raw) : raw;
    if (key in PREFERENCES && isPreferenceValue(key as PreferenceKey, text)) preferences[key] = text as string;
    else ignored.push(key);
  }
  return { preferences: preferences as PartialPreferences, ignored };
}

/** The vault's preferences from the manifest (`dashboard.preferences`). */
export function vaultPreferences(manifest: Readonly<Record<string, unknown>> | null): {
  preferences: PartialPreferences;
  ignored: string[];
} {
  const dashboard = manifest?.["dashboard"];
  if (dashboard === null || typeof dashboard !== "object" || Array.isArray(dashboard))
    return { preferences: {}, ignored: [] };
  return parsePreferences((dashboard as Record<string, unknown>)["preferences"]);
}

/** Local over vault over default. */
export function effectivePreferences(local: PartialPreferences, vault: PartialPreferences): Preferences {
  return { ...DEFAULT_PREFERENCES, ...vault, ...local };
}

/**
 * Every key the dashboard's own settings file may hold, with its allowed values: the preferences plus the
 * sidebar's local state. A closed list: the desktop app (desktop/vault-access/src/settings-allow.txt, the same
 * list, checked by a test) and `lares serve` refuse anything else before writing.
 */
export const SETTINGS_ALLOW: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, PREFERENCES[key].values])),
  sidebar: ["expanded", "collapsed"],
};
