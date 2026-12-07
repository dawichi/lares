/** Bun implementation of core's VaultReader port (the CLI's I/O edge). */
import { join } from "node:path";
import { type PathStyle, relativeToVault, type VaultPath, type VaultReader } from "@lares/core";
import { Glob } from "bun";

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
    // Symlinks are not followed, so nothing outside the vault is read.
    for await (const file of new Glob("**/*").scan({
      cwd: this.root,
      dot: true,
      onlyFiles: true,
      followSymlinks: false,
    })) {
      const first = file.split(/[\\/]/)[0] ?? "";
      if (SKIP_DIRS.has(first) || file.split(/[\\/]/).includes("node_modules")) continue;
      const result = relativeToVault(join(this.root, file), this.root, this.style);
      if (result.ok) paths.push(result.path);
    }
    return paths;
  }

  async readText(path: VaultPath): Promise<string> {
    return Bun.file(join(this.root, ...path.split("/"))).text();
  }
}
