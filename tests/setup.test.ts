/** `lares setup` refusals that need no network (the full install is scripts/e2e-setup.ts). */
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSetupArgs, setup } from "../template/.lares/app/cli/src/setup.ts";
import { EXECUTABLE_ROOTS } from "../template/.lares/app/core/src/index.ts";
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
const base = {
  source: REPO,
  commit: "0".repeat(40),
  name: "brain",
  timezone: "UTC",
  modules: ["media-log"],
  agents: ["claude-code"] as const,
};

test("refuses to start without the full SHA of the reviewed release commit (ADR 0021)", async () => {
  const parent = temp();
  for (const commit of [undefined, "abc123", "v0.1.0", "G".repeat(40)]) {
    const result = await setup({ ...base, commit, vault: join(parent, "brain") });
    expect(result.code).toBe(2);
    expect(result.out).toContain("--commit <the full release commit SHA you reviewed>");
  }
  expect(readdirSync(parent)).toEqual([]);
});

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
  expect(
    parseSetupArgs([
      "--source",
      "s",
      "--vault",
      "v",
      "--name",
      "n",
      "--timezone",
      "UTC",
      "--commit",
      "abc",
      "--tag=v1.0.0",
    ]),
  ).toMatchObject({ commit: "abc", tag: "v1.0.0" });
  expect(parseSetupArgs(["--signers", "file"])).toEqual({ error: "Unexpected argument: --signers" });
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

/** Step 4 of setup/SETUP.md: the agent's review of Lares's own code before anything is installed (ADR 0021). */
async function reviewSection(): Promise<string> {
  const guide = await Bun.file(join(REPO, "setup/SETUP.md")).text();
  const start = guide.indexOf("## 4. Fetch and review the release");
  const end = guide.indexOf("## 5. Install");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return guide.slice(start, end);
}

test("the pre-install review names only paths that exist, and covers every file Lares runs automatically", async () => {
  const review = await reviewSection();
  const named = [...review.matchAll(/`((?:template|scripts)\/[^`\s]+)`/g)].map((m) => m[1] as string);
  expect(named.length).toBeGreaterThan(10);
  for (const path of named) expect(existsSync(join(REPO, path))).toBe(true);
  const covered = (file: string) => named.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));
  // Everything under the executable roots that setup installs: the CLI, hooks, wrappers and adapters.
  const git = Bun.spawnSync(["git", "ls-files", "--", ...EXECUTABLE_ROOTS.map((root) => `template/${root}`)], {
    cwd: REPO,
  });
  const runs = git.stdout
    .toString()
    .split("\n")
    .filter((file) => /^template\/\.lares\/(?:hooks|bin|adapters)\/|^template\/\.lares\/app\/cli\/src\//.test(file));
  expect(runs.length).toBeGreaterThan(30);
  expect(runs.filter((file) => !covered(file))).toEqual([]);
  for (const opener of [
    "template/.lares/app/cli/src/dashboard.ts",
    "template/.lares/app/desktop/src-tauri/src/main.rs",
    "template/.lares/app/desktop/vault-access/src/external.rs",
    "template/.lares/app/cli/src/setup.ts",
    "template/.lares/app/cli/src/upgrade.ts",
  ])
    expect(named).toContain(opener);
});

test("the pre-install review flags network, credentials, scheduler and outside-the-vault effects, and is honest about dependencies", async () => {
  const review = await reviewSection();
  for (const phrase of [
    "not signed",
    "two-factor",
    "uses the network",
    "touches credentials",
    "touches the scheduler",
    "writes outside the vault",
    "did not read the third-party dependencies line by line",
    "scripts/data/licenses.json",
    "minimumReleaseAge = 1209600",
    "bun audit --audit-level=high",
    "rev-parse HEAD",
  ])
    expect(review).toContain(phrase);
  const guide = await Bun.file(join(REPO, "setup/SETUP.md")).text();
  expect(guide).toContain("--commit <commit>");
  expect(guide).not.toMatch(/--signers|allowed-signers|verify-tag/);
});
