/**
 * Settings (spec/ui.md, Settings): quick UI preferences. The user's own choices live in the app's settings file,
 * outside the vault (`settings_read` / `settings_write`, checked again in Rust or `lares serve`). The vault may
 * hold versioned defaults in `.lares/manifest.yaml` (`dashboard.preferences`), which the dashboard only reads.
 * Local wins over vault, vault over the built-in default (core `effectivePreferences`).
 */
import {
  effectivePreferences,
  type HideablePage,
  type PartialPreferences,
  type PreferenceKey,
  type Preferences,
  vaultPreferences,
  ZOOM_DEFAULT,
} from "@lares/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "./components/ui/toast.tsx";
import { type DateFormat, formatDate, formatLongDate, formatMonth } from "./dates.ts";
import { DESKTOP, invoke } from "./ipc.ts";
import { type BrainScope, validatedBrainScope } from "./lib/brain-scope.ts";
import {
  brainChange,
  brainOf,
  createSettingsSaver,
  EMPTY_SETTINGS,
  type LocalSettings,
  parseLocalSettings,
  preferenceChange,
  type SettingsChange,
  serializeLocalSettings,
  sidebarChange,
  type withBrain,
} from "./lib/local-settings.ts";
import { type ZoomAction, ZoomController, zoomAction } from "./lib/zoom.ts";
import { useVault } from "./vault.tsx";

export { EMPTY_SETTINGS, type LocalSettings, parseLocalSettings, serializeLocalSettings };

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
  /**
   * The built-in sidebar pages this brain hides on this computer (page keys: daily, agenda, views, areas, budget,
   * knowledge, data, issues, changes), or `undefined` when there is no local choice: the brain's own
   * `dashboard.sidebar.hide` applies. An empty list is a choice: every page shown. Settings is never in it.
   */
  readonly hiddenPages: readonly HideablePage[] | undefined;
  /** The route this brain opens on at startup on this computer (`areas/health/charts`), or `undefined`. */
  readonly startPage: string | undefined;
  /** Which brain the two choices above belong to; they are off until it is `ready` (docs/operations/sidebar-settings.md). */
  readonly brainScope: BrainScope;
  readonly setHiddenPages: (pages: readonly HideablePage[] | undefined) => void;
  readonly setStartPage: (route: string | undefined) => void;
  /** Forgets this brain's local sidebar and startup choices. */
  readonly restoreBrainDefaults: () => void;
  /** "saved" once the file was written; "failed" while a choice isn't saved: it applies until the dashboard closes. */
  readonly persistence: "idle" | "saved" | "failed";
  /**
   * The desktop window's zoom for this brain, in percent (50 to 200 in steps of 10; 100 when there is no choice). It is
   * the zoom last asked for, and goes back to the saved one when a save fails: the window zooms when the choice is saved.
   */
  readonly zoom: number;
  /** False in web mode (the browser zooms itself) and while this brain can't be told apart. */
  readonly zoomAvailable: boolean;
  /** Sets the zoom to a step of the range; anything else is ignored. */
  readonly setZoom: (percent: number) => void;
  readonly zoomBy: (action: ZoomAction) => void;
  /** The last zoom asked for and a counter that grows with every ask, so the indicator shows again at an end of the range. */
  readonly zoomNotice: ZoomNotice | null;
}

export interface ZoomNotice {
  readonly percent: number;
  readonly seq: number;
}

const SettingsContext = createContext<SettingsValue | null>(null);

/** The one saver of this process: its saves never overlap, so two quick changes can't write out of order. */
const saveSettings = createSettingsSaver({
  read: () => invoke<string>("settings_read"),
  write: (text) => invoke<void>("settings_write", { settings: text }),
});

export function SettingsProvider(props: {
  readonly initial: LocalSettings;
  readonly brainScope: string | null;
  readonly children: ReactNode;
}) {
  const { state } = useVault();
  const toast = useToast();
  const [local, setLocal] = useState<LocalSettings>(props.initial);
  const [persistence, setPersistence] = useState<SettingsValue["persistence"]>("idle");
  const scope = useMemo(() => validatedBrainScope(props.brainScope), [props.brainScope]);
  // The choices that couldn't be saved (`SettingsChange.targets`), until the same choice is saved or reset.
  const unsaved = useRef(new Set<string>());
  const vault = useMemo(
    () => (state.kind === "ready" ? vaultPreferences(state.snapshot.manifest) : { preferences: {}, ignored: [] }),
    [state],
  );
  const preferences = useMemo(
    () => effectivePreferences(local.preferences, vault.preferences),
    [local.preferences, vault.preferences],
  );

  useEffect(() => applyDocumentPreferences(preferences), [preferences]);

  // A change applies to what the owner sees at once, and is saved as a delta: the file is read again, the change
  // is applied to what is there now and the result is written (createSettingsSaver), so what another session saved
  // (other brains, preferences this change didn't touch) is kept. A change that can't be saved stays for this session.
  const change = useCallback(
    (delta: SettingsChange) => {
      setLocal(delta.apply);
      void saveSettings(delta).then((result) => {
        for (const target of delta.targets) {
          if (result.ok) unsaved.current.delete(target);
          else unsaved.current.add(target);
        }
        setPersistence(unsaved.current.size > 0 ? "failed" : "saved");
        if (result.ok) return;
        toast({
          title: "Couldn't save the setting",
          description: `It applies until the dashboard closes. ${result.message}`,
          tone: "danger",
        });
      });
    },
    [toast],
  );

  const set = useCallback(
    <K extends PreferenceKey>(key: K, value: Preferences[K] | undefined) => change(preferenceChange(key, value)),
    [change],
  );
  const setSidebarOpen = useCallback((open: boolean) => change(sidebarChange(open)), [change]);

  const scopeId = scope.kind === "ready" ? scope.id : null;
  const brain = useMemo(() => brainOf(local, scopeId), [local, scopeId]);

  // Zoom (docs/operations/sidebar-settings.md): applied by the app when the choice is saved, so unlike the other choices
  // it can't "apply until the dashboard closes": a failed save puts it back at the saved zoom (lib/zoom.ts).
  const [zoom, setZoomState] = useState(() => brainOf(props.initial, scopeId).zoom ?? ZOOM_DEFAULT);
  const [zoomNotice, setZoomNotice] = useState<ZoomNotice | null>(null);
  const zoomSeq = useRef(0);
  const zoomer = useMemo(() => {
    if (!DESKTOP || scopeId === null) return null;
    const initial = brainOf(props.initial, scopeId).zoom ?? ZOOM_DEFAULT;
    return new ZoomController(
      initial,
      // 100 is the default: it is stored as no entry at all.
      async (percent) => {
        const result = await saveSettings(
          brainChange(scopeId, { zoom: percent === ZOOM_DEFAULT ? undefined : percent }),
        );
        return result.ok ? result : { ok: false, message: result.message };
      },
      (event) => {
        setZoomState(event.percent);
        zoomSeq.current += 1;
        setZoomNotice({ percent: event.percent, seq: zoomSeq.current });
        if (event.kind === "failed")
          toast({
            title: "Couldn't change the zoom",
            description: `The window stays at ${event.percent}%. ${event.message}`,
            tone: "danger",
          });
      },
    );
  }, [scopeId, props.initial, toast]);
  const setZoom = useCallback((percent: number) => zoomer?.set(percent), [zoomer]);
  const zoomBy = useCallback((action: ZoomAction) => zoomer?.apply(action), [zoomer]);
  // The keyboard works wherever the focus is, as in a browser; web mode has no listener, so the browser keeps its own.
  useEffect(() => {
    if (zoomer === null) return;
    const onKey = (event: KeyboardEvent) => {
      const action = zoomAction(event);
      if (action === null) return;
      event.preventDefault();
      zoomer.apply(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomer]);
  const setBrain = useCallback(
    (delta: Parameters<typeof withBrain>[2]) => {
      if (scopeId !== null) change(brainChange(scopeId, delta));
    },
    [scopeId, change],
  );
  const setHiddenPages = useCallback(
    (pages: readonly HideablePage[] | undefined) => setBrain({ hidden: pages }),
    [setBrain],
  );
  const setStartPage = useCallback((route: string | undefined) => setBrain({ start: route }), [setBrain]);
  const restoreBrainDefaults = useCallback(() => setBrain({ hidden: undefined, start: undefined }), [setBrain]);

  const value = useMemo<SettingsValue>(
    () => ({
      preferences,
      local: local.preferences,
      vault: vault.preferences,
      vaultIgnored: vault.ignored,
      sidebarOpen: local.sidebar === "expanded",
      set,
      setSidebarOpen,
      hiddenPages: brain.hidden,
      startPage: brain.start,
      brainScope: scope,
      setHiddenPages,
      setStartPage,
      restoreBrainDefaults,
      persistence,
      zoom,
      zoomAvailable: zoomer !== null,
      setZoom,
      zoomBy,
      zoomNotice,
    }),
    [
      preferences,
      local,
      vault,
      set,
      setSidebarOpen,
      brain,
      scope,
      setHiddenPages,
      setStartPage,
      restoreBrainDefaults,
      persistence,
      zoom,
      zoomer,
      setZoom,
      zoomBy,
      zoomNotice,
    ],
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
