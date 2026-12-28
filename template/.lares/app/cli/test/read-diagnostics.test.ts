/**
 * The CLI reads a vault like the dashboard does (0.6.0 #5, #6): a file that is not UTF-8 or is over the size limit is
 * reported by name, and every other command keeps working. Fictional data only, in a temporary folder.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readVaultFiles, unreadableFiles, type VaultPath } from "@lares/core";
import { contextCommand } from "../src/context.ts";
import { doctor } from "../src/doctor.ts";
import { BunVaultReader } from "../src/fs-reader.ts";

const SCHEMAS = new URL("../../../schemas/", import.meta.url);
let root: string;

const put = (path: string, data: string | Uint8Array) => Bun.write(join(root, path), data);

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "lares-read-diagnostics-"));
  await put(
    ".lares/manifest.yaml",
    "lares: 0.6.0\nbun: 1.3.0\nvault:\n  name: Demo\n  timezone: Europe/Madrid\nmodules: []\n",
  );
  for (const name of ["framework/manifest.schema.json", "types/status.schema.json"]) {
    await put(`.lares/schemas/${name}`, await Bun.file(new URL(name, SCHEMAS)).text());
  }
  await put(
    "areas/home/status.md",
    "---\ntype: status\narea: home\nupdated: 2026-05-01\nsummary: Calm\n---\n# Home\nLantern repairs.\n",
  );
  // "Café" in Latin-1: 0xE9 alone is not UTF-8.
  await put("notes/latin1.md", new Uint8Array([0x23, 0x20, 0x43, 0x61, 0x66, 0xe9, 0x0a]));
  // UTF-16 LE with a byte-order mark.
  await put("notes/utf16.md", new Uint8Array([0xff, 0xfe, 0x23, 0x00, 0x20, 0x00, 0x41, 0x00]));
  await put("notes/big.md", `# Big\n${"x".repeat(200)}\n`);
  await put("notes/alias.md", "---\ntags: *important*\n---\nLantern notes.\n");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("BunVaultReader", () => {
  test("refuses text that is not UTF-8 and files over the limit, by name, instead of decoding them lossily", async () => {
    const reader = new BunVaultReader(root, "posix", 100);
    await expect(reader.readText("notes/latin1.md" as VaultPath)).rejects.toThrow("notes/latin1.md: not UTF-8 text");
    await expect(reader.readText("notes/utf16.md" as VaultPath)).rejects.toThrow("not UTF-8 text");
    await expect(reader.readText("notes/big.md" as VaultPath)).rejects.toThrow("over the 100-byte limit");
    expect(await reader.readText("areas/home/status.md" as VaultPath)).toContain("# Home");
  });

  test("readVaultFiles skips those files and keeps the rest", async () => {
    const files = await readVaultFiles(new BunVaultReader(root, "posix", 200));
    expect(files.has("areas/home/status.md" as VaultPath)).toBe(true);
    const notes = unreadableFiles(files).filter((f) => f.path.startsWith("notes/"));
    expect(notes.map((f) => [f.path, f.reason]).sort()).toEqual([
      ["notes/big.md", "207 bytes, over the 200-byte limit"],
      ["notes/latin1.md", "not UTF-8 text"],
      ["notes/utf16.md", "not UTF-8 text"],
    ]);
  });
});

describe("lares doctor and lares context", () => {
  test("doctor names each unreadable file and the bad frontmatter, and exits 1 instead of crashing", async () => {
    const result = await doctor({ vault: root, json: true, only: "contract" });
    expect(result.code).toBe(1);
    const report = JSON.parse(result.out) as { issues: { code: string; path: string; message: string }[] };
    const found = report.issues.map((i) => [i.code, i.path]);
    expect(found).toContainEqual(["file.unreadable", "notes/latin1.md"]);
    expect(found).toContainEqual(["file.unreadable", "notes/utf16.md"]);
    expect(found).toContainEqual(["frontmatter.invalid-yaml", "notes/alias.md"]);
    for (const issue of report.issues) expect(issue.message).not.toContain(root);
  });

  test("context still searches the readable notes", async () => {
    const result = await contextCommand(root, "lantern", true);
    expect(result.code).toBe(0);
    const out = JSON.parse(result.out) as { matches: { path: string }[] };
    expect(out.matches.map((m) => m.path)).toEqual(["areas/home/status.md"]);
  });
});
