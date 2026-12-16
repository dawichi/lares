/** Bun implementation of core's VaultReader port (the CLI's I/O edge). */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { type PathStyle, relativeToVault, type VaultPath, type VaultReader } from "@lares/core";

export function hostPathStyle(platform: string = process.platform): PathStyle {
  return platform === "win32" ? "win32" : "posix";
}

const SKIP_DIRS = new Set([".git", "node_modules"]);

export class BunVaultReader implements VaultReader {
  constructor(
    private readonly root: string,
    private readonly style: PathStyle = hostPathStyle(),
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

  async readText(path: VaultPath): Promise<string> {
    return Bun.file(join(this.root, ...path.split("/"))).text();
  }
}
