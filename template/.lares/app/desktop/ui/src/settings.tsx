/**
 * Settings (spec/ui.md, Settings): quick UI preferences. The user's own choices live in the app's settings file,
 * outside the vault (`settings_read` / `settings_write`, checked again in Rust or `lares serve`). The vault may
 * hold versioned defaults in `.lares/manifest.yaml` (`dashboard.preferences`), which the dashboard only reads.
 * Local wins over vault, vault over the built-in default (core `effectivePreferences`).
 */
import {
  effectivePreferences,
  type PartialPreferences,
  type PreferenceKey,
  type Preferences,
  parsePreferences,
  vaultPreferences,
} from "@lares/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "./components/ui/toast.tsx";
import { type DateFormat, formatDate, formatLongDate, formatMonth } from "./dates.ts";
import { invoke } from "./ipc.ts";
import { useVault } from "./vault.tsx";

/** What the settings file holds: the preferences plus local-only UI state. */
export interface LocalSettings {
  readonly preferences: PartialPreferences;
  /** The sidebar's state on this computer (not a vault preference). */
  readonly sidebar: "expanded" | "collapsed";
}

export const EMPTY_SETTINGS: LocalSettings = { preferences: {}, sidebar: "expanded" };

export function parseLocalSettings(text: string): LocalSettings {
  try {
    const value = JSON.parse(text) as unknown;
    const { preferences } = parsePreferences(value);
    const sidebar = (value as Record<string, unknown> | null)?.["sidebar"] === "collapsed" ? "collapsed" : "expanded";
    return { preferences, sidebar };
  } catch {
    return EMPTY_SETTINGS;
  }
}

export function serializeLocalSettings(settings: LocalSettings): string {
  return JSON.stringify({ ...settings.preferences, sidebar: settings.sidebar });
}

export async function loadLocalSettings(): Promise<LocalSettings> {
  try {
    return parseLocalSettings(await invoke<string>("settings_read"));
  } catch {
    return EMPTY_SETTINGS;
  }
}

/** Theme and density are attributes on <html>, so the CSS tokens follow them (styles.css). */
export function applyDocumentPreferences(preferences: Pick<Preferences, "theme" | "density">): void {
  const root = document.documentElement;
  if (preferences.theme === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = preferences.theme;
  root.dataset["density"] = preferences.density;
}

interface SettingsValue {
  readonly preferences: Preferences;
  readonly local: PartialPreferences;
  readonly vault: PartialPreferences;
  /** Keys in the vault's `dashboard.preferences` that the dashboard doesn't know or whose value is invalid. */
  readonly vaultIgnored: readonly string[];
  readonly sidebarOpen: boolean;
  /** Sets a preference on this computer; `undefined` goes back to the vault's or the built-in default. */
  readonly set: <K extends PreferenceKey>(key: K, value: Preferences[K] | undefined) => void;
  readonly setSidebarOpen: (open: boolean) => void;
  /** "saved" once the file was written; "failed" keeps the choice for this session only. */
  readonly persistence: "idle" | "saved" | "failed";
}

const SettingsContext = createContext<SettingsValue | null>(null);

export function SettingsProvider(props: { readonly initial: LocalSettings; readonly children: ReactNode }) {
  const { state } = useVault();
  const toast = useToast();
  const [local, setLocal] = useState<LocalSettings>(props.initial);
  const [persistence, setPersistence] = useState<SettingsValue["persistence"]>("idle");
  const first = useRef(true);
  const vault = useMemo(
    () => (state.kind === "ready" ? vaultPreferences(state.snapshot.manifest) : { preferences: {}, ignored: [] }),
    [state],
  );
  const preferences = useMemo(
    () => effectivePreferences(local.preferences, vault.preferences),
    [local.preferences, vault.preferences],
  );

  useEffect(() => applyDocumentPreferences(preferences), [preferences]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    invoke("settings_write", { settings: serializeLocalSettings(local) })
      .then(() => setPersistence("saved"))
      .catch((error: unknown) => {
        setPersistence("failed");
        toast({
          title: "Couldn't save the setting",
          description: `It applies until the dashboard closes. ${error instanceof Error ? error.message : String(error)}`,
          tone: "danger",
        });
      });
  }, [local, toast]);

  const set = useCallback(<K extends PreferenceKey>(key: K, value: Preferences[K] | undefined) => {
    setLocal((current) => {
      const next: Record<string, string> = { ...current.preferences };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return { ...current, preferences: next as PartialPreferences };
    });
  }, []);
  const setSidebarOpen = useCallback(
    (open: boolean) => setLocal((current) => ({ ...current, sidebar: open ? "expanded" : "collapsed" })),
    [],
  );

  const value = useMemo<SettingsValue>(
    () => ({
      preferences,
      local: local.preferences,
      vault: vault.preferences,
      vaultIgnored: vault.ignored,
      sidebarOpen: local.sidebar === "expanded",
      set,
      setSidebarOpen,
      persistence,
    }),
    [preferences, local, vault, set, setSidebarOpen, persistence],
  );
  return <SettingsContext.Provider value={value}>{props.children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsValue {
  const value = useContext(SettingsContext);
  if (value === null) throw new Error("useSettings must be used within a SettingsProvider.");
  return value;
}

/** Date formatting with the user's Date format setting. */
export function useDates() {
  const format = useSettings().preferences.date_format as DateFormat;
  return useMemo(
    () => ({
      format,
      date: (date: string, options?: Parameters<typeof formatDate>[2]) => formatDate(date, format, options),
      long: (date: string) => formatLongDate(date, format),
      month: (month: string, long = false) => formatMonth(month, format, long),
    }),
    [format],
  );
}
