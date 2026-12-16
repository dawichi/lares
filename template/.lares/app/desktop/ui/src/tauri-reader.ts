/** core's VaultReader port over the desktop app's Rust commands (`vault_list`, `vault_read_text`). */
import { isRelevantFile, toVaultPath, type VaultPath, type VaultReader } from "@lares/core";
import { type Entry, invoke } from "./ipc.ts";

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
  async listFiles(): Promise<readonly VaultPath[]> {
    const files: VaultPath[] = [];
    const walk = async (dir: string): Promise<void> => {
      const entries = await invoke<Entry[]>("vault_list", { path: dir });
      for (const entry of entries) {
        if (entry.kind === "directory") {
          if (worthWalking(entry.path)) await walk(entry.path);
        } else {
          const path = toVaultPath(entry.path);
          if (path.ok && isRelevantFile(path.path)) files.push(path.path);
        }
      }
    };
    await walk("");
    return files;
  }

  readText(path: VaultPath): Promise<string> {
    return invoke<string>("vault_read_text", { path });
  }
}
