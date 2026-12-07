/** Loads the vault once through the Rust reader and shares the snapshot with every view (read-only). */
import { buildSnapshot, readVaultFiles, type VaultPath, type VaultSnapshot } from "@lares/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { TauriVaultReader } from "./tauri-reader.ts";

export type VaultState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly snapshot: VaultSnapshot;
      /** The text of every file read (for Markdown bodies). */
      readonly files: ReadonlyMap<VaultPath, string>;
      readonly name: string;
      /** Today in the vault's timezone (manifest.yaml `vault.timezone`). */
      readonly today: string;
    };

const VaultContext = createContext<{ state: VaultState; reload: () => void }>({
  state: { kind: "loading" },
  reload: () => {},
});

function manifestVault(snapshot: VaultSnapshot): { name: string; timezone: string } {
  const vault = snapshot.manifest?.["vault"] as Record<string, unknown> | undefined;
  return {
    name: typeof vault?.["name"] === "string" ? vault["name"] : "Unnamed vault",
    timezone: typeof vault?.["timezone"] === "string" ? vault["timezone"] : "UTC",
  };
}

/** YYYY-MM-DD in a time zone (the UI may read the clock; core never does). */
export function todayIn(timezone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export async function loadVault(): Promise<VaultState> {
  try {
    const files = await readVaultFiles(new TauriVaultReader());
    const snapshot = buildSnapshot(files);
    const { name, timezone } = manifestVault(snapshot);
    return { kind: "ready", snapshot, files, name, today: todayIn(timezone) };
  } catch (error) {
    return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}

export function VaultProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<VaultState>({ kind: "loading" });
  const reload = useCallback(() => {
    setState({ kind: "loading" });
    loadVault().then(setState);
  }, []);
  useEffect(reload, [reload]);
  return <VaultContext.Provider value={{ state, reload }}>{children}</VaultContext.Provider>;
}

export function useVault() {
  return useContext(VaultContext);
}
