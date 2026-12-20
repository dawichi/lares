/**
 * The dashboard's own settings file in web mode (spec/ui.md, Settings): the same file and the same rules as the
 * desktop app (`desktop/vault-access/src/settings.rs`), checked against the shared cases in
 * `fixtures/conformance/settings.json`: a closed allow-list of keys and values (core `SETTINGS_ALLOW`), plus the
 * two per-brain keys of core's `brain-settings.ts`. It lives in the app's config folder, outside the vault, and is
 * the only thing `lares serve` ever writes.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isBrainKey, isBrainSetting, SETTINGS_ALLOW } from "@lares/core";

export const SETTINGS_FILE = "settings.json";
export const MAX_SETTINGS_BYTES = 4096;
export const MAX_ENTRIES = 32;
/** The Tauri app identifier: the desktop app keeps its settings in `<config dir>/lares.dashboard/`. */
const APP_ID = "lares.dashboard";

/** The folder Tauri's `app_config_dir()` uses, so desktop and web mode share one settings file. */
export function settingsDir(env: Readonly<Record<string, string | undefined>>, platform: string): string | null {
  const home = env["HOME"] ?? env["USERPROFILE"];
  if (platform === "darwin") return home === undefined ? null : join(home, "Library/Application Support", APP_ID);
  if (platform === "win32") return env["APPDATA"] === undefined ? null : join(env["APPDATA"], APP_ID);
  const config = env["XDG_CONFIG_HOME"] ?? (home === undefined ? undefined : join(home, ".config"));
  return config === undefined ? null : join(config, APP_ID);
}

/** The checked settings as a compact JSON text, or an error message. */
export function checkSettings(text: string): { ok: true; text: string } | { ok: false; message: string } {
  if (new TextEncoder().encode(text).length > MAX_SETTINGS_BYTES)
    return { ok: false, message: `settings are larger than ${MAX_SETTINGS_BYTES} bytes` };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, message: String(error) };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return { ok: false, message: "settings must be a JSON object" };
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_ENTRIES) return { ok: false, message: `settings have more than ${MAX_ENTRIES} entries` };
  for (const [key, v] of entries) {
    if (isBrainKey(key)) {
      if (!isBrainSetting(key, v))
        return { ok: false, message: `settings entry ${JSON.stringify(key)} is not allowed` };
      continue;
    }
    const values = Object.hasOwn(SETTINGS_ALLOW, key) ? SETTINGS_ALLOW[key] : undefined;
    if (values === undefined) return { ok: false, message: `settings key ${JSON.stringify(key)} is not allowed` };
    if (typeof v !== "string" || !values.includes(v))
      return { ok: false, message: `settings value for ${JSON.stringify(key)} is not allowed` };
  }
  return { ok: true, text: JSON.stringify(Object.fromEntries(entries)) };
}

/** The stored text, or `{}` when there is none or it is too large. */
export function readSettings(dir: string): string {
  const path = join(dir, SETTINGS_FILE);
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size <= MAX_SETTINGS_BYTES ? readFileSync(path, "utf8") : "{}";
  } catch {
    return "{}";
  }
}

/** Replaces the settings file atomically with checked text. */
export function writeSettings(dir: string, text: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `${SETTINGS_FILE}.${process.pid}.tmp`);
  try {
    writeFileSync(temp, text, { mode: 0o600 });
    renameSync(temp, join(dir, SETTINGS_FILE));
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
