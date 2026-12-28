/** Bun implementation of core's VaultReader port (the CLI's I/O edge). */

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { type PathStyle, relativeToVault, type VaultPath, type VaultReader } from "@lares/core";

export function hostPathStyle(platform: string = process.platform): PathStyle {
  return platform === "win32" ? "win32" : "posix";
}

const SKIP_DIRS = new Set([".git", "node_modules"]);

/** The dashboard's read limit (desktop/vault-access, `lares serve`): the CLI reports what the dashboard cannot read. */
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;

export class BunVaultReader implements VaultReader {
  constructor(
    private readonly root: string,
    private readonly style: PathStyle = hostPathStyle(),
    private readonly maxBytes: number = MAX_TEXT_BYTES,
  ) {}

  async listFiles(): Promise<readonly VaultPath[]> {
    const paths: VaultPath[] = [];
    // Prune before descent. Filtering a recursive glob still walks every repository.
    const visit = (dir: string) => {
      for (const entry of readdirSync(join(this.root, dir), { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name) || (!dir && /^(workspaces|mirrors)$/i.test(entry.name))) continue;
        const file = join(dir, entry.name);
        if (entry.isDirectory()) visit(file);
        else if (entry.isFile()) {
          const result = relativeToVault(join(this.root, file), this.root, this.style);
          if (result.ok) paths.push(result.path);
        }
      }
    };
    visit("");
    return paths;
  }

  /**
   * The file's UTF-8 text, like the dashboard's readers: over the size limit or not valid UTF-8 is an error that
   * names the problem, never a lossy decoding (a Latin-1 export would otherwise read as replacement characters).
   */
  async readText(path: VaultPath): Promise<string> {
    const file = join(this.root, ...path.split("/"));
    const size = statSync(file).size;
    if (size > this.maxBytes) throw new Error(`${path}: ${size} bytes, over the ${this.maxBytes}-byte limit`);
    const bytes = await Bun.file(file).bytes();
    // The file may have grown between the size check and the read.
    if (bytes.length > this.maxBytes) throw new Error(`${path}: over the ${this.maxBytes}-byte limit`);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error(`${path}: not UTF-8 text`);
    }
  }
}
