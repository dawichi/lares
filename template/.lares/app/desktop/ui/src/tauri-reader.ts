/** core's VaultReader port over the desktop app's Rust commands (`vault_list`, `vault_read_text`). */
import { isRelevantFile, toVaultPath, type VaultPath, type VaultReader } from "@lares/core";
import { DESKTOP, type Entry, invoke, listFolder } from "./ipc.ts";
import { isLocalDocumentPath } from "./lib/local-documents.ts";

/** Folders core never needs: not walked, so large trees (framework code, build output) cost nothing. */
function worthWalking(dir: string): boolean {
  if (/^(mirrors|workspaces)$/i.test(dir) || dir === "derived" || dir === "sources" || dir.startsWith("sources/"))
    return false;
  if (dir === ".lares") return true;
  if (dir.startsWith(".lares/")) {
    return dir.startsWith(".lares/schemas") || dir.startsWith(".lares/modules") || dir.startsWith(".lares/views");
  }
  return true;
}

export class TauriVaultReader implements VaultReader {
  /**
   * The PDF and image files the last walk saw, from the listing's metadata alone (their bytes are never
   * read). Links to them become chips that open them (components/LocalDocumentChip.tsx).
   */
  documents: ReadonlySet<string> = new Set();

  /**
   * The folders the last walk couldn't list. Nothing under them is returned, and the shell names them
   * (components/IncompleteData.tsx).
   */
  missing: readonly string[] = [];

  /**
   * The folders (`""` is the vault root) whose last listing left out entries for lack of permission. The rest of
   * each is returned.
   */
  partial: readonly string[] = [];

  async listFiles(): Promise<readonly VaultPath[]> {
    const files: VaultPath[] = [];
    const documents = new Set<string>();
    const failed: string[] = [];
    const partial: string[] = [];
    const walk = async (dir: string, sourcesOnly = false): Promise<void> => {
      let entries: Entry[];
      try {
        const listing = await listFolder(dir);
        entries = listing.entries;
        if (listing.incomplete) partial.push(dir);
      } catch (error) {
        // Without the root there is nothing to show; any other folder is left out and named in a warning.
        if (dir === "") throw error;
        failed.push(dir);
        return;
      }
      for (const entry of entries) {
        // The Rust listing omits sources unless a subfolder was explicitly allowed. Only collect
        // document metadata there, never feed source files to the content reader.
        if (sourcesOnly || entry.path === "sources") {
          if (!DESKTOP || !entry.path.startsWith(dir === "" ? "sources" : `${dir}/`)) continue;
          if (entry.kind === "directory") await walk(entry.path, true);
          else if (isLocalDocumentPath(entry.path)) documents.add(entry.path);
        } else if (entry.kind === "directory") {
          if (worthWalking(entry.path)) await walk(entry.path);
        } else {
          const path = toVaultPath(entry.path);
          if (path.ok && isRelevantFile(path.path)) files.push(path.path);
          else if (path.ok && isLocalDocumentPath(path.path)) documents.add(path.path);
        }
      }
    };
    await walk("");
    this.missing = failed.sort();
    this.partial = partial.sort();
    this.documents = documents;
    return files;
  }

  readText(path: VaultPath): Promise<string> {
    return invoke<string>("vault_read_text", { path });
  }
}
