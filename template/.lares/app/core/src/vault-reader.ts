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

/** A listed file that could not be read, with a reason that never quotes its content. */
export interface UnreadableFile {
  readonly path: VaultPath;
  readonly reason: string;
}

/**
 * The files read from a vault: the readable ones by path, and the ones that could not be read. `buildSnapshot`
 * reports each unreadable file as a `file.unreadable` issue, so one bad file never hides the rest of the vault.
 */
export class VaultFiles extends Map<VaultPath, string> {
  readonly unreadable: readonly UnreadableFile[];
  constructor(entries: Iterable<readonly [VaultPath, string]>, unreadable: readonly UnreadableFile[] = []) {
    super(entries);
    this.unreadable = unreadable;
  }
}

/** The files that a value from `readVaultFiles` could not read; none for any other map. */
export function unreadableFiles(files: ReadonlyMap<VaultPath, string>): readonly UnreadableFile[] {
  return files instanceof VaultFiles ? files.unreadable : [];
}

/** A reader's error as a short reason, without the vault path (the issue names the file) or file content. */
function readFailure(path: VaultPath, error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const message = raw.startsWith(`${path}: `) ? raw.slice(path.length + 2) : raw;
  if (/not utf-?8|not text|invalid.*(utf|encod)|malformed.*utf/i.test(message)) return "not UTF-8 text";
  if (/too large|over the .*limit|bytes, over/i.test(message)) return message.includes("limit") ? message : "too large";
  if (/not found|enoent|no such file/i.test(message)) return "no longer there (moved or deleted while it was read)";
  if (/permission|eacces|eperm|not allowed/i.test(message)) return "permission denied";
  return "read failed";
}

/**
 * Reads every relevant file through the port. A file that fails to read (not UTF-8, too large, deleted between the
 * listing and the read, a permission error) is recorded in `unreadable` and skipped; the others are still read.
 * Only a failure to list the vault rejects. Text with a NUL character (UTF-16 without a byte-order mark, a binary
 * file named .md or .csv) is not the UTF-8 text the contract requires: it is unreadable too.
 */
export async function readVaultFiles(reader: VaultReader): Promise<VaultFiles> {
  const paths = (await reader.listFiles()).filter(isRelevantFile);
  const results = await Promise.all(
    paths.map(async (path): Promise<readonly [VaultPath, string] | UnreadableFile> => {
      try {
        const text = await reader.readText(path);
        return text.includes("\0") ? { path, reason: "not UTF-8 text" } : ([path, text] as const);
      } catch (error) {
        return { path, reason: readFailure(path, error) };
      }
    }),
  );
  const entries: (readonly [VaultPath, string])[] = [];
  const unreadable: UnreadableFile[] = [];
  for (const result of results) {
    if (Array.isArray(result)) entries.push(result as readonly [VaultPath, string]);
    else unreadable.push(result as UnreadableFile);
  }
  return new VaultFiles(entries, unreadable);
}
