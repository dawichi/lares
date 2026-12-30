/** Refreshes the vault through the Rust reader and shares the snapshot with every view (read-only). */
import {
  buildSnapshot,
  readVaultFiles,
  unreadableFiles,
  type VaultPath,
  type VaultSnapshot,
  vaultDay,
} from "@lares/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DESKTOP } from "./ipc.ts";
import { TauriVaultReader } from "./tauri-reader.ts";

export type VaultState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly snapshot: VaultSnapshot;
      /** The text of every file read (for Markdown bodies). */
      readonly files: ReadonlyMap<VaultPath, string>;
      /** PDF and image files in the brain (paths only, never read): the targets of document chips. */
      readonly documents: ReadonlySet<string>;
      readonly name: string;
      /** Today in the vault's timezone (manifest.yaml `vault.timezone`), else the system's. */
      readonly today: string;
      readonly checked: number;
      /** Folders that couldn't be listed: nothing under them is in this state. */
      readonly missing?: readonly string[];
      /** Folders (`""` is the root) listed without some items that may not be opened (web mode). */
      readonly partial?: readonly string[];
    };

/** Exported for the built-app checks, which show views over a vault they make up (markdown-rich-self-test.tsx). */
export const VaultContext = createContext<{ state: VaultState; reload: () => void }>({
  state: { kind: "loading" },
  reload: () => {},
});

function vaultName(snapshot: VaultSnapshot): string {
  const vault = snapshot.manifest?.["vault"] as Record<string, unknown> | undefined;
  return typeof vault?.["name"] === "string" ? vault["name"] : "Unnamed brain";
}

/** Today for the vault (the UI may read the clock and the system zone; core never does). */
export function todayFor(
  snapshot: VaultSnapshot,
  now: Date,
  systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  return vaultDay(snapshot.timezone, now, systemZone).date;
}

/** The previous document set when nothing changed (so links keep their identity), else the new one. */
function sameSet(previous: VaultState | undefined, next: ReadonlySet<string>): ReadonlySet<string> {
  const before = previous?.kind === "ready" ? previous.documents : undefined;
  return before !== undefined && before.size === next.size && [...next].every((p) => before.has(p)) ? before : next;
}

/** The same unreadable files, for the same reasons: a refresh where they changed must rebuild the snapshot. */
function sameUnreadable(before: ReadonlyMap<VaultPath, string>, after: ReadonlyMap<VaultPath, string>): boolean {
  const key = (files: ReadonlyMap<VaultPath, string>) =>
    JSON.stringify(unreadableFiles(files).map((file) => [file.path, file.reason]));
  return key(before) === key(after);
}

/**
 * Reads the vault and builds its snapshot. One file the reader can't return (not UTF-8, over the size limit, deleted
 * between the listing and the read) never fails the load: it is a `file.unreadable` issue in Data issues, and every
 * other file is shown. A folder that can't be listed is left out and named in `missing`. A vault root that can't be
 * listed fails the load. The result never carries over data that could not be read this time: `previous` only saves
 * rebuilding when every file read has the same text.
 */
export async function loadVault(previous?: VaultState): Promise<VaultState> {
  try {
    const reader = new TauriVaultReader();
    const files = await readVaultFiles(reader);
    const documents = DESKTOP ? sameSet(previous, reader.documents) : new Set<string>();
    const now = new Date();
    if (
      previous?.kind === "ready" &&
      previous.files.size === files.size &&
      [...files].every(([p, t]) => previous.files.get(p) === t) &&
      sameUnreadable(previous.files, files)
    ) {
      return {
        kind: "ready",
        name: previous.name,
        files: previous.files,
        documents,
        missing: reader.missing,
        partial: reader.partial,
        snapshot: previous.snapshot,
        today: todayFor(previous.snapshot, now),
        checked: now.getTime(),
      };
    }
    const snapshot = buildSnapshot(files);
    const name = vaultName(snapshot);
    const today = todayFor(snapshot, now);
    const { missing, partial } = reader;
    return { kind: "ready", snapshot, files, documents, missing, partial, name, today, checked: now.getTime() };
  } catch (error) {
    return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}

export function VaultProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<VaultState>({ kind: "loading" });
  const last = useRef<VaultState>(state);
  const busy = useRef(false);
  const reload = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    void loadVault(last.current)
      .then((next) => {
        // A failed refresh replaces the snapshot too: access may have been taken away.
        last.current = next;
        setState(next);
      })
      .finally(() => {
        busy.current = false;
      });
  }, []);
  useEffect(() => {
    reload();
    const visible = () => {
      if (!document.hidden) reload();
    };
    const timer = window.setInterval(visible, 60000);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [reload]);
  return <VaultContext.Provider value={{ state, reload }}>{children}</VaultContext.Provider>;
}

export function useVault() {
  return useContext(VaultContext);
}
