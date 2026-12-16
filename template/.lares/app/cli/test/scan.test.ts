import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanCommand } from "../src/scan.ts";
import { tempVault, write } from "./git-vault.ts";

// Fake credentials are assembled at run time so this file holds no value that looks real.
const TOKEN = `ghp_${"a1B2".repeat(9)}`;
const IBAN = `GB82 ${"WEST"} 1234 5698 7654 32`;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup() {
  const vault = tempVault({ git: false });
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "lares-scan-")));
  cleanups.push(vault.cleanup, () => rmSync(outside, { recursive: true, force: true }));
  return { vault: vault.dir, outside };
}

test("a clean file passes and says what it did and did not prove", async () => {
  const { vault, outside } = setup();
  write(outside, "notes.md", "Dinner on Friday.\nPassword: in the password manager\n");
  const result = await scanCommand([join(outside, "notes.md")], vault);
  expect(result.code).toBe(0);
  expect(result.out).toContain("Scanned 1 files");
  expect(result.out).toContain("not a guarantee");
});

test("findings name the path, line and rule but never print a value", async () => {
  const { vault, outside } = setup();
  write(outside, "export/a.csv", `date,note\n2026-01-02,paid to ${IBAN}\n`);
  write(outside, "export/b.txt", `token = ${TOKEN}\nfine\n`);
  const result = await scanCommand([join(outside, "export")], vault);
  expect(result.code).toBe(1);
  expect(result.out).toContain("export/a.csv:2:");
  expect(result.out).toContain("secret.iban");
  expect(result.out).toContain("export/b.txt:1:");
  expect(result.out).toContain("secret.token");
  expect(result.out).not.toContain(TOKEN);
  expect(result.out).not.toContain(TOKEN.slice(0, 8));
  expect(result.out).not.toContain("WEST");
  expect(result.out).not.toContain("5698");
});

test("relative selections resolve against the given folder", async () => {
  const { vault, outside } = setup();
  write(outside, "in.txt", "ok\n");
  expect((await scanCommand(["in.txt"], vault, outside)).code).toBe(0);
  const missing = await scanCommand(["nope.txt"], vault, outside);
  expect(missing.code).toBe(2);
  expect(missing.out).toContain("not found");
});

test("a symlink, selected or nested, stops the command before anything is scanned", async () => {
  const { vault, outside } = setup();
  write(outside, "real.txt", `${TOKEN}\n`);
  write(outside, "dir/ok.txt", "fine\n");
  symlinkSync(join(outside, "real.txt"), join(outside, "link.txt"));
  const selected = await scanCommand([join(outside, "link.txt")], vault);
  expect(selected.code).toBe(2);
  expect(selected.out).toContain("symlink");
  symlinkSync(join(outside, "real.txt"), join(outside, "dir/nested.txt"));
  const nested = await scanCommand([join(outside, "dir")], vault);
  expect(nested.code).toBe(2);
  expect(nested.out).toContain("nothing was scanned");
  expect(nested.out).not.toContain("Scanned");
  // A folder reached through a link is refused too.
  symlinkSync(join(outside, "dir"), join(outside, "dirlink"));
  expect((await scanCommand(["dirlink/ok.txt"], vault, outside)).code).toBe(2);
});

test("workspaces/ at the vault root is refused as a selection and skipped in a walk", async () => {
  const { vault } = setup();
  write(vault, "workspaces/project/secret.txt", `${TOKEN}\n`);
  write(vault, "areas/note.md", "plain\n");
  write(vault, ".git/config", `${TOKEN}\n`);
  write(vault, "node_modules/x/index.js", `${TOKEN}\n`);
  const refused = await scanCommand([join(vault, "workspaces", "project")], vault);
  expect(refused.code).toBe(2);
  expect(refused.out).toContain("workspaces/ is reserved");
  const walked = await scanCommand([vault], vault);
  expect(walked.code).toBe(0);
  expect(walked.out).toContain("workspaces/ (1)");
  expect(walked.out).toContain(".git folders (1)");
  expect(walked.out).not.toContain(TOKEN);
  // The reserved root is matched ignoring case and a symlink named like it is still refused.
  expect((await scanCommand([join(vault, "WorkSpaces")], vault)).code).toBe(2);
});

test("files that cannot be scanned make the result not clean", async () => {
  const { vault, outside } = setup();
  writeFileSync(join(outside, "image.bin"), Buffer.from([0x89, 0x50, 0x00, 0x47]));
  writeFileSync(join(outside, "big.txt"), Buffer.alloc(4 * 1024 * 1024 + 1, 0x61));
  const result = await scanCommand([outside], vault);
  expect(result.code).toBe(1);
  expect(result.out).toContain("Not scanned");
  expect(result.out).toContain("image.bin: binary");
  expect(result.out).toContain("big.txt: over 4 MiB");
});

test("usage and environment errors exit 2", async () => {
  const { vault, outside } = setup();
  expect((await scanCommand([], vault)).code).toBe(2);
  expect((await scanCommand(["--json", outside], vault)).out).toContain("Unknown option");
  expect((await scanCommand(["--help"], vault)).code).toBe(0);
  expect((await scanCommand([outside], join(outside, "not-a-vault"))).out).toContain("Not a Lares vault");
  mkdirSync(join(outside, "empty"));
  const empty = await scanCommand([join(outside, "empty")], vault);
  expect(empty).toMatchObject({ code: 0 });
});
