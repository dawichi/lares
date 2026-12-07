import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunVaultReader, hostPathStyle } from "../src/fs-reader.ts";

let root: string;
let outside: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "lares-reader-"));
  outside = await mkdtemp(join(tmpdir(), "lares-outside-"));
  await Bun.write(join(root, ".lares/manifest.yaml"), "lares: 0.0.0\n");
  await Bun.write(join(root, "areas/home/status.md"), "# Home\n");
  await Bun.write(join(root, ".git/config"), "[core]\n");
  await Bun.write(join(root, ".lares/app/node_modules/pkg/index.js"), "");
  await Bun.write(join(outside, "secret.md"), "outside");
  await mkdir(join(root, "links"));
  await symlink(outside, join(root, "links/out"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

test("lists vault files, skipping .git, node_modules and symlinked directories", async () => {
  const files = [...(await new BunVaultReader(root, "posix").listFiles())].sort();
  expect(files).toEqual([".lares/manifest.yaml", "areas/home/status.md"] as never);
});

test("reads text by vault path", async () => {
  const reader = new BunVaultReader(root, "posix");
  expect(await reader.readText("areas/home/status.md" as never)).toBe("# Home\n");
});

test("host path style follows the platform", () => {
  expect(hostPathStyle("win32")).toBe("win32");
  expect(hostPathStyle("darwin")).toBe("posix");
  expect(hostPathStyle("linux")).toBe("posix");
});
