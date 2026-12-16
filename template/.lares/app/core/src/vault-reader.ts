import type { VaultPath } from "./vault-path.ts";

/**
 * Port through which core reads a vault (ADR 0007). Implemented at the edges: Bun in the CLI,
 * Rust commands in the desktop app, the `lares serve` API in web mode.
 */
export interface VaultReader {
  /** Every file in the vault, vault-relative. Implementations skip `.git/` and `node_modules/`. */
  listFiles(): Promise<readonly VaultPath[]>;
  readText(path: VaultPath): Promise<string>;
}

const SKIPPED = [".git/", "node_modules/", "derived/", "sources/"];

/** Files core needs: content Markdown, CSV, schemas, the manifest and module manifests. */
export function isRelevantFile(path: VaultPath): boolean {
  if (/^(private|workspaces|mirrors)\//i.test(path)) return false;
  if (SKIPPED.some((prefix) => path.startsWith(prefix)) || path.includes("/node_modules/")) return false;
  if (path.startsWith(".lares/")) {
    return (
      path === ".lares/manifest.yaml" ||
      (path.startsWith(".lares/schemas/") && path.endsWith(".json")) ||
      /^\.lares\/views\/[^/]+\.view\.yaml$/.test(path) ||
      /^\.lares\/modules\/[^/]+\/module\.yaml$/.test(path)
    );
  }
  return path.endsWith(".md") || path.endsWith(".csv");
}

/** Reads every relevant file through the port. */
export async function readVaultFiles(reader: VaultReader): Promise<Map<VaultPath, string>> {
  const paths = (await reader.listFiles()).filter(isRelevantFile);
  const entries = await Promise.all(paths.map(async (path) => [path, await reader.readText(path)] as const));
  return new Map(entries);
}
