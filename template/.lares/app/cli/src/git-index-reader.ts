/**
 * VaultReader over the Git index (`lares doctor --staged`, LARES-014): the files exactly as they will be
 * committed. Honors GIT_INDEX_FILE, so it also sees the temporary index of `git commit --only`.
 * Two git calls in total: `ls-files` and one `cat-file --batch`.
 */
import { isRelevantFile, type VaultPath, type VaultReader, vaultPath } from "@lares/core";
import type { Runner } from "./process.ts";

export class GitIndexReader implements VaultReader {
  private contents: Map<VaultPath, string> | null = null;

  constructor(
    private readonly root: string,
    private readonly run: Runner,
  ) {}

  private async load(): Promise<Map<VaultPath, string>> {
    if (this.contents !== null) return this.contents;
    const listed = await this.run(["git", "ls-files", "-s", "-z"], { cwd: this.root });
    if (listed === null || listed.code !== 0)
      throw new Error(`git ls-files failed: ${listed?.stderr ?? "git not found"}`);
    const entries: { path: VaultPath; sha: string }[] = [];
    for (const record of listed.stdout.split("\0")) {
      const match = /^(\d{6}) ([0-9a-f]+) (\d)\t(.+)$/s.exec(record);
      if (match && /^workspaces(?:\/|$)/i.test(match[4] ?? ""))
        throw new Error("workspaces/ must never be tracked by the vault.");
      if (match === null || match[3] !== "0" || match[1] === "160000") continue; // skip conflicts and submodules
      const path = vaultPath(match[4] as string);
      if (isRelevantFile(path)) entries.push({ path, sha: match[2] as string });
    }
    const batch = entries.length === 0 ? [] : await this.catFile(entries.map((e) => e.sha));
    this.contents = new Map(entries.map((entry, i) => [entry.path, batch[i] ?? ""]));
    return this.contents;
  }

  /** Reads blobs with one `git cat-file --batch` (output framed by byte sizes). */
  private async catFile(shas: readonly string[]): Promise<string[]> {
    const proc = Bun.spawn(["git", "cat-file", "--batch"], {
      cwd: this.root,
      stdin: new TextEncoder().encode(`${shas.join("\n")}\n`),
      stdout: "pipe",
      stderr: "pipe",
    });
    const bytes = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
    if ((await proc.exited) !== 0) throw new Error("git cat-file failed");
    const decoder = new TextDecoder();
    const out: string[] = [];
    let offset = 0;
    for (let i = 0; i < shas.length; i++) {
      const newline = bytes.indexOf(10, offset);
      const header = decoder.decode(bytes.subarray(offset, newline));
      const size = Number(header.split(" ")[2]);
      if (!Number.isFinite(size)) throw new Error(`git cat-file: unexpected header "${header}"`);
      out.push(decoder.decode(bytes.subarray(newline + 1, newline + 1 + size)));
      offset = newline + 1 + size + 1;
    }
    return out;
  }

  async listFiles(): Promise<readonly VaultPath[]> {
    return [...(await this.load()).keys()];
  }

  async readText(path: VaultPath): Promise<string> {
    return (await this.load()).get(path) ?? "";
  }
}
