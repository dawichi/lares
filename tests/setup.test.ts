/** `lares setup` refusals that need no network (the full install is scripts/e2e-setup.ts). */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSetupArgs, setup } from "../template/.lares/app/cli/src/setup.ts";
import { REPO } from "./helpers.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function temp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "lares-setup-")));
  dirs.push(d);
  return d;
}
const base = { source: REPO, name: "brain", timezone: "UTC", modules: ["media-log"], agents: ["claude-code"] as const };

test("checks everything first and writes nothing when something is wrong", async () => {
  const parent = temp();
  const vault = join(parent, "brain");
  const result = await setup({ ...base, vault, name: "Bad Name", timezone: "Mars/Olympus", modules: ["nope"] });
  expect(result.code).toBe(2);
  expect(result.out).toContain("nothing was written");
  expect(result.out).toContain('Vault name "Bad Name"');
  expect(result.out).toContain('Unknown timezone "Mars/Olympus"');
  expect(result.out).toContain('Unknown module "nope"');
  expect(readdirSync(parent)).toEqual([]);
});

test("refuses an unknown use, language or backup choice before writing anything", async () => {
  const parent = temp();
  const result = await setup({
    ...base,
    vault: join(parent, "brain"),
    use: "team" as never,
    language: "English",
    backup: "cloud" as never,
  });
  expect(result.code).toBe(2);
  expect(result.out).toContain('Unknown use "team"');
  expect(result.out).toContain('Language "English"');
  expect(result.out).toContain('Unknown backup choice "cloud"');
  expect(readdirSync(parent)).toEqual([]);
});

test("refuses a source that is not at a release tag (this working copy is not tagged)", async () => {
  const result = await setup({ ...base, vault: join(temp(), "brain") });
  expect(result.out).toMatch(/not at a release tag|nothing was written/);
});

test("refuses a non-empty target folder", async () => {
  const vault = temp();
  writeFileSync(join(vault, "keep.txt"), "mine");
  const result = await setup({ ...base, vault });
  expect(result.out).toContain("already exists and is not empty");
  expect(readdirSync(vault)).toEqual(["keep.txt"]);
});

test("refuses a vault inside a synced folder", async () => {
  const parent = temp();
  mkdirSync(join(parent, ".stfolder"));
  const result = await setup({ ...base, vault: join(parent, "brain") });
  expect(result.out).toContain("safety.synced-folder");
});

test("parseSetupArgs", () => {
  expect(
    parseSetupArgs(["--source", "s", "--vault=v", "--name", "n", "--timezone", "UTC", "--agents", "codex,claude-code"]),
  ).toMatchObject({
    source: "s",
    vault: "v",
    agents: ["codex", "claude-code"],
    modules: [],
  });
  expect(
    parseSetupArgs([
      ...["--source", "s", "--vault", "v", "--name", "n", "--timezone", "UTC"],
      ...["--use", "work", "--language=pt-BR", "--backup", "none"],
    ]),
  ).toMatchObject({ use: "work", language: "pt-BR", backup: "none", modules: [] });
  expect(parseSetupArgs(["--vault", "v"])).toEqual({ error: "--source is required" });
  expect(parseSetupArgs(["--bogus", "x"])).toEqual({ error: "Unexpected argument: --bogus" });
});

test("setup/SETUP.md suggests the same areas and modules per use as core (ADR 0020)", async () => {
  const { useProfile, VAULT_USES } = await import("../template/.lares/app/core/src/index.ts");
  const guide = await Bun.file(join(REPO, "setup/SETUP.md")).text();
  for (const use of VAULT_USES) {
    const row = guide.split("\n").find((line) => line.startsWith(`| ${use} |`));
    expect(row).toBeDefined();
    const areas = [...(row?.split("|")[3] ?? "").matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
    expect(areas).toEqual(useProfile(use).suggestedAreas.map((a) => a.name));
    for (const module of useProfile(use).suggestedModules) expect(row?.split("|")[2]).toContain(`\`${module}\``);
  }
});
