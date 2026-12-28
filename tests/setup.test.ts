/** `lares setup` refusals that need no network (the full install is scripts/e2e-setup.ts). */
import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewPlan } from "../template/.lares/app/cli/src/change-plan.ts";
import {
  launcherScript,
  manifestProblems,
  manifestValue,
  parseSetupArgs,
  setup,
  setupSummary,
} from "../template/.lares/app/cli/src/setup.ts";
import { GIT_ENV } from "../template/.lares/app/cli/test/git-vault.ts";
import {
  EXECUTABLE_ROOTS,
  parseYamlMapping,
  satisfies,
  stringifyYamlMapping,
} from "../template/.lares/app/core/src/index.ts";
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

test("refuses a source that is not at a release tag", async () => {
  const vault = join(temp(), "brain");
  const result = await setup({ ...base, source: fakeRelease(">=0.0.0", false), vault });
  expect(result.code).toBe(2);
  expect(result.out).toContain("not at a release tag");
  expect(existsSync(vault)).toBe(false);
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

/** Step 3 of setup/SETUP.md: the agent's review of Lares's own code before anything is installed (ADR 0021). */
async function reviewSection(): Promise<string> {
  const guide = await Bun.file(join(REPO, "setup/SETUP.md")).text();
  const start = guide.indexOf("## 3. Fetch and review the release");
  const end = guide.indexOf("## 4. Plan");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return guide.slice(start, end);
}

test("the pre-install review names only paths that exist, and covers every file Lares runs automatically", async () => {
  const review = await reviewSection();
  const named = [...review.matchAll(/`((?:template|scripts)\/[^`\s]+)`/g)].map((m) => m[1] as string);
  expect(named.length).toBeGreaterThan(3);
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
});

test("the pre-install look-over fetches an exact annotated tag and pins its commit, without running it", async () => {
  const review = await reviewSection();
  const fence = review.match(/```sh\n([\s\S]*?)```/)?.[1] ?? "";
  const commands = fence
    .split("\n")
    .map((line) => line.replace(/\s+#.*$/, "").trim())
    .filter(Boolean);
  expect(commands[0]).toMatch(/^git clone --depth 1 --branch vX\.Y\.Z "<upstream URL>" "<cache>\/lares-vX\.Y\.Z"$/);
  expect(commands).toContain('git -C "<cache>/lares-vX.Y.Z" cat-file -t refs/tags/vX.Y.Z');
  expect(commands).toContain('git -C "<cache>/lares-vX.Y.Z" rev-parse HEAD');
  // Only git reads the release: nothing from it runs before the user confirms.
  expect(commands.every((command) => command.startsWith("git "))).toBe(true);
  // The outside effects it lists name real places: the launcher's folder and the scheduled backup.
  expect(review).toContain("~/.local/bin");
  const guide = await Bun.file(join(REPO, "setup/SETUP.md")).text();
  const setupBlock =
    [...guide.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1] ?? "").find((b) => b.includes('main.ts" setup')) ?? "";
  expect(setupBlock).toContain("--commit <commit>");
  expect(setupBlock).toContain('--source "<cache>/lares-vX.Y.Z" --tag vX.Y.Z');
  expect(guide).not.toMatch(/--signers|allowed-signers|verify-tag/);
});

test("the `lares` launcher on PATH runs the vault of the current folder, --vault, or refuses (two vaults)", () => {
  const root = temp();
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "lares"), launcherScript("posix"), { mode: 0o755 });
  // Two vaults whose shims print which vault they are.
  for (const name of ["brain", "work-notes"]) {
    mkdirSync(join(root, name, ".lares/bin"), { recursive: true });
    mkdirSync(join(root, name, "about"));
    writeFileSync(join(root, name, ".lares/manifest.yaml"), `vault:\n  name: ${name}\n`);
    writeFileSync(join(root, name, ".lares/bin/lares"), `#!/bin/sh\necho "${name} $*"\n`, { mode: 0o755 });
  }
  const lares = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync([join(bin, "lares"), ...args], { cwd });
    return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}`.trim() };
  };
  expect(lares(join(root, "brain"), "build")).toEqual({ code: 0, out: "brain build" });
  expect(lares(join(root, "work-notes", "about"), "build")).toEqual({ code: 0, out: "work-notes build" });
  expect(lares(join(root, "brain"), "doctor", "--vault", join(root, "work-notes"))).toEqual({
    code: 0,
    out: `work-notes doctor --vault ${join(root, "work-notes")}`,
  });
  const outside = lares(root, "doctor");
  expect(outside.code).toBe(2);
  expect(outside.out).toContain("not inside a Lares vault");
  expect(lares(root, "doctor", `--vault=${join(root, "nope")}`).code).toBe(2);
});

test("the Windows launcher walks up from the current folder and honors --vault", () => {
  const cmd = launcherScript("win32");
  expect(cmd).toContain('if "%~1"=="--vault" set "dir=%~f2"');
  expect(cmd).toContain('if exist "%dir%\\.lares\\manifest.yaml" if exist "%dir%\\.lares\\bin\\lares.cmd" goto run');
  expect(cmd).toContain("not inside a Lares vault");
  expect(cmd.split("\r\n").length).toBeGreaterThan(10);
});

test("the manifest is written with the YAML library: a vault named 123 stays a string and passes the schema (S10)", () => {
  const value = manifestValue({ ...base, name: "123", vault: "/v", backup: "none" }, "0.1.0", "1.4.4", "2026-12-13", [
    { name: "media-log", version: "0.1.0", source: "upstream" },
  ]);
  const text = stringifyYamlMapping(value);
  const parsed = parseYamlMapping(text);
  expect(parsed.ok && (parsed.value["vault"] as Record<string, unknown>)["name"]).toBe("123");
  expect(manifestProblems(REPO, value)).toEqual([]);
  expect(manifestProblems(REPO, { ...value, lares: "one" })[0]).toContain("/lares");
});

test("--backup external is recorded with its date, passes the schema and may be approved in chat (v0.3.0)", () => {
  const value = manifestValue({ ...base, vault: "/v", backup: "external" }, "0.3.0", "1.4.4", "2026-12-16", []);
  expect(value["backup"]).toEqual({ mode: "external", confirmed: "2026-12-16" });
  expect(manifestProblems(REPO, value)).toEqual([]);
  // The schema also accepts the description that `lares backup external --description` adds later.
  const described = { ...value, backup: { ...(value["backup"] as object), description: "Time Machine to a NAS" } };
  expect(manifestProblems(REPO, described)).toEqual([]);
  expect(manifestProblems(REPO, { ...value, backup: { mode: "external", description: "x".repeat(121) } })).not.toEqual(
    [],
  );
  expect(
    parseSetupArgs(["--source", "s", "--vault", "v", "--name", "n", "--timezone", "UTC", "--backup", "external"]),
  ).toMatchObject({
    backup: "external",
  });
});

test("the setup summary for external backups is honest and offers the chat approval; none still needs a terminal", () => {
  const plan = reviewPlan("Set up vault from v0.3.0", ["context"], [], []);
  const summary = (backup: "external" | "none" | "local") =>
    setupSummary(
      { ...base, vault: "/home/robin/brain", binDir: "/b", backup },
      "/home/robin/brain",
      "v0.3.0",
      "a".repeat(40),
      plan,
    );
  const external = summary("external");
  expect(external).toContain("external: backups you run outside Lares");
  expect(external).toContain("Lares can't verify them and doctor says so");
  expect(external).toContain("approve this plan in chat with your agent");
  expect(summary("local")).toContain("approve this plan in chat with your agent");
  expect(summary("none")).toContain("Run setup in your own terminal");
});

/** A tiny release checkout: enough for setup's preflight, which runs before anything is written. */
function fakeRelease(range: string, tagged = true): string {
  const source = temp();
  const put = (path: string, text: string) => {
    mkdirSync(join(source, path, ".."), { recursive: true });
    writeFileSync(join(source, path), text);
  };
  put("template/.lares/app/cli/src/main.ts", "");
  put("template/.lares/app/package.json", JSON.stringify({ packageManager: `bun@${Bun.version}` }));
  put(
    "template/.lares/schemas/framework/manifest.schema.json",
    readFileSync(join(REPO, "template/.lares/schemas/framework/manifest.schema.json"), "utf8"),
  );
  put("modules/media-log/module.yaml", `name: media-log\nversion: 0.1.0\nlares: "${range}"\n`);
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", ...args], { cwd: source, env: { ...process.env, ...GIT_ENV } }).stdout.toString();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "release");
  if (tagged) git("tag", "-a", "-m", "release", "v0.1.0");
  return source;
}

test("setup checks module compatibility with the release before writing anything (S9)", async () => {
  const parent = temp();
  const vault = join(parent, "brain");
  const refused = await setup({ ...base, source: fakeRelease(">=0.0.0 <0.1.0"), vault, commit: "0".repeat(40) });
  expect(refused.code).toBe(2);
  expect(refused.out).toContain('Module "media-log" supports Lares >=0.0.0 <0.1.0, not 0.1.0');
  expect(readdirSync(parent)).toEqual([]);
  const fits = await setup({ ...base, source: fakeRelease(">=0.0.0 <0.2.0-0"), vault, commit: "0".repeat(40) });
  expect(fits.out).not.toContain("supports Lares");
});

test("the shipped modules accept the 0.1 through 0.6 release series (S9)", async () => {
  for (const module of ["media-log", "finance-ledger"]) {
    const parsed = parseYamlMapping(readFileSync(join(REPO, "modules", module, "module.yaml"), "utf8"));
    const range = parsed.ok ? String(parsed.value["lares"]) : "";
    for (const version of ["0.1.0-beta", "0.1.0-beta.10", "0.1.0", "0.1.3", "0.2.0-beta", "0.2.0", "0.2.1"])
      expect(satisfies(version, range)).toBe(true);
    expect(satisfies("0.3.0-beta", range)).toBe(true);
    expect(satisfies("0.3.0", range)).toBe(true);
    expect(satisfies("0.4.7", range)).toBe(true);
    expect(satisfies("0.5.0-beta", range)).toBe(true);
    expect(satisfies("0.5.0", range)).toBe(true);
    expect(satisfies("0.5.4", range)).toBe(true);
    expect(satisfies("0.6.0-beta", range)).toBe(true);
    expect(satisfies("0.6.0", range)).toBe(true);
    expect(satisfies("0.6.3", range)).toBe(true);
    expect(satisfies("0.7.0-beta", range)).toBe(false);
    expect(satisfies("0.7.0", range)).toBe(false);
  }
});

test("setup/SETUP.md resolves the release before the plan, and checks PATH before the first backup command (N1)", async () => {
  const guide = await Bun.file(join(REPO, "setup/SETUP.md")).text();
  const at = (heading: string) => guide.indexOf(heading);
  expect(at("## 3. Fetch and review the release")).toBeLessThan(at("## 4. Plan"));
  expect(at("## 4. Plan")).toBeLessThan(at("## 5. Install"));
  const plan = guide.slice(at("## 4. Plan"), at("## 5. Install"));
  expect(plan).toContain("`<commit>`");
  const backups = guide.slice(at("## 7. Backups"), at("## 8. Afterwards"));
  expect(backups.indexOf("command -v lares")).toBeGreaterThan(0);
  expect(backups.indexOf("command -v lares")).toBeLessThan(backups.indexOf("lares backup init"));
  // The install step names the flag that prints the full inventory, and setup accepts it.
  expect(guide).toContain("--list-files");
  expect(
    parseSetupArgs(["--source", "s", "--vault", "v", "--name", "n", "--timezone", "UTC", "--list-files"]),
  ).toMatchObject({
    listFiles: true,
  });
});

test("the setup confirmation fits one screen and names the external effects (N1)", () => {
  const files = Array.from({ length: 400 }, (_, i) => ({
    path: i < 300 ? `.lares/app/file-${i}.ts` : `about/note-${i}.md`,
    before: null,
    after: { bytes: Buffer.from("x\n".repeat(50)), executable: false },
  }));
  const plan = reviewPlan("Set up vault from v0.1.0", ["context"], files, ["# Release notes\n".repeat(80)]);
  expect(plan.summary.split("\n").length).toBeGreaterThan(400); // the full inventory, behind --list-files
  const short = setupSummary(
    { ...base, vault: "/home/robin/brain", binDir: "/home/robin/.local/bin", backup: "offsite", use: "personal" },
    "/home/robin/brain",
    "v0.1.0",
    "a".repeat(40),
    plan,
  );
  expect(short.split("\n").length).toBeLessThanOrEqual(24);
  for (const part of [
    "/home/robin/brain",
    "media-log",
    "offsite",
    "400: 300 framework",
    "--list-files",
    "Network",
    "Credentials",
    "Scheduled",
    "/home/robin/.local/bin",
    `--approve setup:${plan.digest}`,
    "your own terminal",
  ])
    expect(short).toContain(part);
});

test("setup approval is scoped to a single operation and requires the entire digest", () => {
  const args = ["--source", "s", "--vault", "v", "--name", "n", "--timezone", "UTC"];
  const digest = "a".repeat(64);
  const approve = ["--approve", `setup:${digest}`];
  expect(parseSetupArgs([...args, "--plan"])).toMatchObject({ planOnly: true });
  expect(parseSetupArgs([...args, ...approve])).toMatchObject({ approve: `setup:${digest}` });
  for (const extra of [
    ["--approve", "yes"],
    ["--approve", `ordinary:${digest}`],
    ["--approve", "setup:0123456789ab"],
    ["--plan", ...approve],
    ["--list-files", ...approve],
    [...approve, ...approve],
    ["--name", "--plan"],
  ]) {
    expect(parseSetupArgs([...args, ...extra])).toHaveProperty("error");
  }
});

test("display identity is independent from the vault id; dashboard routes are local", () => {
  const opts = parseSetupArgs([
    "--source",
    "s",
    "--vault",
    "v",
    "--name",
    "brain",
    "--timezone",
    "UTC",
    "--app-name",
    "Mi Estudio",
  ]);
  expect(opts).toMatchObject({ name: "brain", appName: "Mi Estudio" });
  for (const name of ["Mi Estudio", "Órbita", "東京", "Studio-2"]) {
    const value = manifestValue({ ...base, vault: "/v", appName: name }, "0.4.0", "1.4.4", "2026-12-16", []);
    expect(value).toMatchObject({ vault: { name: "brain" }, dashboard: { app_name: name } });
    expect(manifestProblems(REPO, value)).toEqual([]);
    for (const dashboard of [
      { app_name: "../Other" },
      { app_name: "A\nB" },
      { app_name: "" },
      { home: "https://example.invalid" },
      { navigation: [{ route: "../areas", label: "x" }] },
    ])
      expect(manifestProblems(REPO, { ...value, dashboard }).length).toBeGreaterThan(0);
  }
});

test("the second brain can opt into a distinct app name without changing the first brain's defaults", () => {
  const home = temp();
  const personal = manifestValue(
    { ...base, vault: join(home, "personal"), name: "personal" },
    "0.5.0",
    "1.4.4",
    "2026-12-20",
    [],
  );
  const work = manifestValue(
    { ...base, vault: join(home, "work"), name: "work", use: "work", appName: "Lares Work" },
    "0.5.0",
    "1.4.4",
    "2026-12-20",
    [],
  );
  expect(personal).not.toHaveProperty("dashboard");
  expect(work).toMatchObject({ vault: { name: "work" }, dashboard: { app_name: "Lares Work" } });
  expect(manifestProblems(REPO, personal)).toEqual([]);
  expect(manifestProblems(REPO, work)).toEqual([]);
  expect(manifestProblems(REPO, { ...work, dashboard: { app_name: "Lares Work", custom_icon: true } })).toEqual([]);
});
