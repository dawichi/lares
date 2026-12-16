import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPORT_MANIFEST, exportCommand } from "../src/export.ts";
import { tempVault, write } from "./git-vault.ts";

// Fake credentials are assembled at run time so this file holds no value that looks real.
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup() {
  const vault = tempVault({ git: false });
  const out = realpathSync(mkdtempSync(join(tmpdir(), "lares-export-")));
  cleanups.push(vault.cleanup, () => rmSync(out, { recursive: true, force: true }));
  write(vault.dir, "areas/home/plan.md", "# Plan\nPaint the hall.\n");
  write(vault.dir, "areas/home/budget.csv", "item,amount\npaint,40\n");
  return { vault: vault.dir, out, to: join(out, "shared") };
}

const digestOf = (text: string) => /Export digest: ([a-f0-9]{64})/.exec(text)?.[1] ?? "";
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((p) => p.replaceAll("\\", "/"))
    .sort();

test("the preview writes nothing and lists what is exported and what is left out", async () => {
  const { vault, to } = setup();
  write(vault, "areas/home/private/notes.md", "owner only\n");
  write(vault, "areas/home/AGENTS.md", "agent rules\n");
  write(vault, "areas/home/.env", "A=1\n");
  const result = await exportCommand(["--path", "areas", "--to", to], vault);
  expect(result.code).toBe(0);
  expect(result.out).toContain("Nothing has been written");
  expect(result.out).toContain("areas/home/plan.md");
  expect(result.out).toContain("areas/home/budget.csv");
  expect(result.out).toContain("areas/home/private/  (in a private, restricted or local-only folder)");
  expect(result.out).toContain("areas/home/AGENTS.md  (an agent instruction file)");
  expect(result.out).toContain("areas/home/.env  (a credential or key file)");
  expect(result.out).toContain("--approve");
  expect(existsSync(to)).toBe(false);
  expect(digestOf(result.out)).toMatch(/^[a-f0-9]{64}$/);
});

test("the manifest does not reveal the names of explicitly selected but withheld notes", async () => {
  const { vault, to } = setup();
  write(vault, "areas/home/owner-opinion.md", "---\nprivate: true\n---\nPrivate.");
  const args = ["--path", "areas/home/owner-opinion.md", "--path", "areas/home/plan.md", "--to", to];
  const preview = await exportCommand(args, vault);
  expect((await exportCommand([...args, "--approve", digestOf(preview.out)], vault)).code).toBe(0);
  expect(readFileSync(join(to, EXPORT_MANIFEST), "utf8")).not.toContain("owner-opinion");
});

test("the reviewed digest writes the export and a manifest, with no Git metadata", async () => {
  const { vault, out, to } = setup();
  write(vault, ".git/config", "[core]\n");
  write(vault, "areas/home/.gitignore", "x\n");
  write(vault, "areas/home/restricted/a.md", "no\n");
  write(vault, "areas/home/Local-Only/b.md", "no\n");
  const args = ["--path", "areas", "--to", to];
  const preview = await exportCommand(args, vault);
  const done = await exportCommand([...args, "--approve", digestOf(preview.out)], vault);
  expect(done.code).toBe(0);
  expect(done.out).toContain("Nothing was sent anywhere");
  expect(files(to)).toEqual([EXPORT_MANIFEST, "areas", "areas/home", "areas/home/budget.csv", "areas/home/plan.md"]);
  expect(readFileSync(join(to, "areas/home/plan.md"), "utf8")).toBe("# Plan\nPaint the hall.\n");
  const manifest = JSON.parse(readFileSync(join(to, EXPORT_MANIFEST), "utf8"));
  expect(manifest).toMatchObject({
    format: "lares-export/1",
    direction: "export-only",
    approvedDigest: digestOf(preview.out),
  });
  expect(manifest.files.map((f: { path: string }) => f.path)).toEqual(["areas/home/budget.csv", "areas/home/plan.md"]);
  expect(manifest.excluded).toEqual({ "git-metadata": 1, "privacy-folder": 2 });
  // The manifest names neither the vault nor any folder of this machine, and has no clock.
  const text = readFileSync(join(to, EXPORT_MANIFEST), "utf8");
  expect(text).not.toContain(vault);
  expect(text).not.toContain(out);
  expect(text).not.toContain("private/");
  expect(readdirSync(out).filter((n) => n.startsWith(".lares-export-"))).toEqual([]);
});

test("a wrong digest, a changed file or another destination writes nothing", async () => {
  const { vault, out, to } = setup();
  const args = ["--path", "areas/home", "--to", to];
  const digest = digestOf((await exportCommand(args, vault)).out);
  const wrong = await exportCommand([...args, "--approve", "0".repeat(64)], vault);
  expect(wrong.code).toBe(2);
  expect(wrong.out).toContain("no longer matches");
  expect(existsSync(to)).toBe(false);
  write(vault, "areas/home/plan.md", "# Plan\nEdited after the review.\n");
  expect((await exportCommand([...args, "--approve", digest], vault)).code).toBe(2);
  expect(existsSync(to)).toBe(false);
  const fresh = digestOf((await exportCommand(args, vault)).out);
  const elsewhere = await exportCommand(
    ["--path", "areas/home", "--to", join(out, "other"), "--approve", fresh],
    vault,
  );
  expect(elsewhere.code).toBe(2);
  expect(existsSync(join(out, "other"))).toBe(false);
});

test("notes, rows and files marked private are left out, and unreadable marks fail closed", async () => {
  const { vault, to } = setup();
  write(vault, "notes/open.md", "---\naudience: shareable\nprocessing: standard\nprivate: false\n---\nfine\n");
  write(vault, "notes/p1.md", "---\nprivate: true\n---\nx\n");
  write(vault, "notes/p2.md", "---\naudience: family\n---\nx\n");
  write(vault, "notes/p3.md", "---\nprocessing: restricted\n---\nx\n");
  write(vault, "notes/p4.md", "---\nprivate: [oops\n---\nx\n");
  write(vault, "notes/t1.md", "| Name | Private |\n| --- | --- |\n| a | no |\n| b | yes |\n");
  write(
    vault,
    "notes/t2.md",
    "| Name | Private |\n| --- | --- |\n| a | no |\n\ntext\n\n| X | Audience |\n| - | - |\n| 1 | team |\n",
  );
  write(vault, "notes/ok-table.md", "| Name | Private |\n| --- | --- |\n| a | no |\n");
  write(vault, "notes/rows.csv", "id,private\n1,\n2,true\n");
  write(vault, "notes/open.csv", "id,private\n1,no\n");
  write(vault, "notes/broken.csv", 'id,private\n1,"unterminated\n');
  writeFileSync(join(vault, "notes/photo.png"), Buffer.from([0x89, 0x50, 0x00, 0x47]));
  writeFileSync(join(vault, "notes/latin1.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  writeFileSync(join(vault, "notes/huge.txt"), Buffer.alloc(1024 * 1024 + 1, 0x61));
  const preview = await exportCommand(["--path", "notes", "--to", to], vault);
  expect(preview.code).toBe(0);
  const [included, left] = preview.out.split("Left out:");
  for (const kept of ["notes/open.md", "notes/ok-table.md", "notes/open.csv"]) expect(included).toContain(kept);
  for (const dropped of [
    "p1.md",
    "p2.md",
    "p3.md",
    "t1.md",
    "t2.md",
    "rows.csv",
    "photo.png",
    "latin1.txt",
    "huge.txt",
  ])
    expect(included).not.toContain(dropped);
  expect(left).toContain("notes/p1.md  (marked private");
  expect(left).toContain("notes/p4.md  (its privacy marks cannot be read)");
  expect(left).toContain("notes/t2.md  (its privacy marks cannot be read)");
  expect(left).toContain("notes/broken.csv  (its privacy marks cannot be read)");
  expect(left).toContain("notes/rows.csv  (marked private");
  expect(left).toContain("notes/photo.png  (binary or not UTF-8 text");
  expect(left).toContain("notes/latin1.txt  (binary or not UTF-8 text");
  expect(left).toContain("notes/huge.txt  (over 1 MiB)");
});

test("a secret in what would be exported blocks the export without printing it", async () => {
  const { vault, to } = setup();
  write(vault, "areas/home/leak.md", `The token is ${TOKEN}\n`);
  const result = await exportCommand(["--path", "areas", "--to", to], vault);
  expect(result.code).toBe(1);
  expect(result.out).toContain("areas/home/leak.md:1");
  expect(result.out).toContain("secret.token");
  expect(result.out).toContain("No digest was issued");
  expect(result.out).not.toContain(TOKEN);
  expect(result.out).not.toContain("--approve");
  expect(existsSync(to)).toBe(false);
  // The same secret in a left-out file does not block.
  const clean = setup();
  write(clean.vault, "areas/home/private/leak.md", `${TOKEN}\n`);
  expect((await exportCommand(["--path", "areas", "--to", clean.to], clean.vault)).code).toBe(0);
});

test("a symlink anywhere in the selection stops the export", async () => {
  const { vault, out, to } = setup();
  writeFileSync(join(out, "outside.md"), "elsewhere\n");
  symlinkSync(join(out, "outside.md"), join(vault, "areas/home/link.md"));
  const nested = await exportCommand(["--path", "areas", "--to", to], vault);
  expect(nested.code).toBe(2);
  expect(nested.out).toContain("a symlink");
  expect(nested.out).toContain("areas/home/link.md");
  const selected = await exportCommand(["--path", "areas/home/link.md", "--to", to], vault);
  expect(selected.out).toContain("passes through a symlink");
  symlinkSync(join(vault, "areas/home"), join(vault, "alias"));
  expect((await exportCommand(["--path", "alias/plan.md", "--to", to], vault)).out).toContain(
    "passes through a symlink",
  );
  // Even a link named like an excluded folder is refused, not skipped.
  const second = setup();
  symlinkSync(out, join(second.vault, "areas/home/private"));
  expect((await exportCommand(["--path", "areas", "--to", second.to], second.vault)).out).toContain("a symlink");
  expect(existsSync(to)).toBe(false);
});

test("selections that are reserved, excluded or outside the vault are refused", async () => {
  const { vault, to } = setup();
  write(vault, "workspaces/app/readme.md", "not vault data\n");
  write(vault, "WorkSpaces/app/readme.md", "not vault data\n");
  write(vault, "private/me.md", "x\n");
  write(vault, ".lares/state/x.json", "{}\n");
  write(vault, ".git/config", "[core]\n");
  const refuse = async (path: string, text: string) => {
    const result = await exportCommand(["--path", path, "--to", to], vault);
    expect(result.code).toBe(2);
    expect(result.out).toContain(text);
  };
  await refuse("workspaces", "never exported");
  await refuse("WorkSpaces/app/readme.md", "never exported");
  await refuse("private", "never exported");
  await refuse(".lares/state", "never exported");
  await refuse(".git", "never exported");
  await refuse(".", "not the vault root");
  await refuse("../escape", "inside the vault");
  await refuse("/etc", "inside the vault");
  await refuse("areas\\home", "use /");
  await refuse("missing", "not found");
  expect(existsSync(to)).toBe(false);
});

test("the destination must be a new folder outside the vault", async () => {
  const { vault, out, to } = setup();
  const inside = await exportCommand(["--path", "areas", "--to", join(vault, "shared")], vault);
  expect(inside.out).toContain("outside the vault");
  mkdirSync(to);
  expect((await exportCommand(["--path", "areas", "--to", to], vault)).out).toContain("already exists");
  expect((await exportCommand(["--path", "areas", "--to", join(out, "no", "such", "new")], vault)).out).toContain(
    "existing folder",
  );
  expect((await exportCommand(["--path", "areas", "--to", join(vault, "..")], vault)).code).toBe(2);
  symlinkSync(join(out, "target-missing"), join(out, "dangling"));
  expect((await exportCommand(["--path", "areas", "--to", join(out, "dangling")], vault)).out).toContain(
    "already exists",
  );
  expect(readdirSync(to)).toEqual([]);
});

test("relative destinations resolve against the given folder", async () => {
  const { vault, out } = setup();
  const preview = await exportCommand(["--path", "areas", "--to", "copy"], vault, out);
  expect(preview.out).toContain(join(out, "copy"));
  expect(
    (await exportCommand(["--path", "areas", "--to", "copy", "--approve", digestOf(preview.out)], vault, out)).code,
  ).toBe(0);
  expect(existsSync(join(out, "copy", "areas/home/plan.md"))).toBe(true);
});

test("usage errors exit 2 and --help exits 0", async () => {
  const { vault, to } = setup();
  const usage = async (args: string[]) => expect((await exportCommand(args, vault)).code).toBe(2);
  await usage([]);
  await usage(["--to", to]);
  await usage(["--path", "areas"]);
  await usage(["--path", "areas", "--to", to, "--approve", "abc"]);
  await usage(["--path", "areas", "--to", to, "--to", to]);
  await usage(["--path", "areas", "--to", to, "--json"]);
  await usage(["--path", "areas", "--to"]);
  expect((await exportCommand(["--help"], vault)).code).toBe(0);
  expect((await exportCommand(["--path", "a", "--to", to], join(to, "not-a-vault"))).out).toContain(
    "Not a Lares vault",
  );
});

test("overlapping selections export each file once, in a stable order", async () => {
  const { vault, to } = setup();
  const a = await exportCommand(["--path", "areas", "--path", "areas/home/plan.md", "--to", to], vault);
  const b = await exportCommand(["--path", "areas/home/plan.md", "--path", "areas", "--to", to], vault);
  expect(digestOf(a.out)).toBe(digestOf(b.out));
  expect(a.out.match(/areas\/home\/plan\.md {2}/g)?.length).toBe(1);
});
