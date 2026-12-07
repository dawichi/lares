/**
 * The desktop app's IPC. `withGlobalTauri` exposes `window.__TAURI__.core.invoke`, so no npm package is
 * needed. Every command is defined in Rust (desktop/src-tauri) and checked there against the allow-list.
 */
interface TauriGlobal {
  readonly core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
}

declare global {
  interface Window {
    readonly __TAURI__?: TauriGlobal;
  }
}

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = window.__TAURI__;
  if (tauri === undefined) return Promise.reject(new Error("Not running in the Lares desktop app."));
  return tauri.core.invoke<T>(command, args);
}

export interface Entry {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly size: number;
}

export interface LaunchInfo {
  readonly mode: "normal" | "self-test";
  readonly allow: readonly string[];
}
