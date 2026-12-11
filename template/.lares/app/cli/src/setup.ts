/**
 * `lares setup` (LARES-031, journey J1): the scripted part of /setup. The agent runs the interview from
 * setup/SETUP.md, fetches a release tag into a cache outside any vault, and runs this command from that
 * checkout. It checks everything before writing anything, then builds the vault:
 *
 *   template/.lares → .lares (framework, locked)      template/vault → vault root (user files)
 *   modules → planner (framework locked, scaffold)     manifest.yaml, bun install, git init (no remote),
 *   hooks, agent adapters, skill links, upstream.lock, a `lares` forwarder on PATH, doctor, first commit.
 *
 * It never deletes anything. If a step fails after writing started, it stops and reports the partial vault.
 */
import {
  chmodSync,
  copyFileSync,
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  BACKUP_MODES,
  type BackupMode,
  fillTemplate,
  isInstalledOrBuilt,
  isLockable,
  isValidDate,
  isVaultUse,
  LANGUAGE_TAG,
  NO_BACKUP_PHRASE,
  planModuleInstall,
  useProfile,
  useTemplateVars,
  VAULT_USES,
  type VaultUse,
} from "@lares/core";
import { confirmTyped } from "./backup-platform.ts";
import { type Confirm, reviewPlan, terminalConfirm } from "./change-plan.ts";
import { type CommandResult, doctor } from "./doctor.ts";
import { putImage } from "./evolution-files.ts";
import { installHooks } from "./git-floor.ts";
import { writeUpstreamLock } from "./lock.ts";
import { type Runner, runProcess } from "./process.ts";
import { OBJECT_ID, ReleaseCache, upstreamUrl } from "./release.ts";
import { defaultSafetyContext, hostPlatform, locationFindings } from "./safety.ts";

export const AGENTS = ["claude-code", "codex"] as const;
export type Agent = (typeof AGENTS)[number];

export interface SetupOptions {
  /** A checkout of an upstream release tag (the cache), never `main`. */
  readonly source: string;
  readonly vault: string;
  readonly name: string;
  readonly timezone: string;
  /** What the vault is for (ADR 0020); shapes the starting files only. Default: personal. */
  readonly use?: VaultUse | undefined;
  /** The language agents write notes in (BCP 47). Default: en. */
  readonly language?: string | undefined;
  /** The backup choice, recorded in manifest.yaml. `none` needs the typed confirmation. Default: not recorded. */
  readonly backup?: BackupMode | undefined;
  /** The typed confirmation for `--backup none` (default: the owner types the phrase in their terminal). */
  readonly confirmTyped?: (message: string, phrase: string) => Promise<boolean>;
  /** Modules are opt-in: none is installed unless named here. */
  readonly modules: readonly string[];
  readonly agents: readonly Agent[];
  /** Where to put the `lares` forwarder (default: ~/.local/bin). */
  readonly binDir?: string | undefined;
  /** The install date for scaffold files (default: today in `timezone`). */
  readonly date?: string | undefined;
  readonly run?: Runner;
  /** The release commit the owner's agent reviewed (ADR 0021); setup refuses any other commit. */
  readonly commit?: string | undefined;
  readonly tag?: string | undefined;
  readonly confirm?: Confirm;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Every file under `dir`, relative and with forward slashes, skipping node_modules and `skip`ped folders. */
function walk(dir: string, rel = "", skip: (path: string) => boolean = () => false): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(join(dir, rel), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const path = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.name === "node_modules" || skip(path)) return [];
    return e.isDirectory() ? walk(dir, path, skip) : e.isFile() ? [path] : [];
  });
}

function writeFile(path: string, text: string, mode?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (mode !== undefined && process.platform !== "win32") chmodSync(path, mode);
}

/** The release the source checkout is at: an exact tag, its commit and where it came from. */
async function sourceRelease(source: string, run: Runner) {
  const git = (args: string[]) => run(["git", "-C", source, ...args]);
  const tag = (await git(["describe", "--tags", "--exact-match", "HEAD"]))?.stdout.trim() ?? "";
  const commit = (await git(["rev-parse", "HEAD"]))?.stdout.trim() ?? "";
  const remote = await git(["remote", "get-url", "origin"]);
  const repository = remote?.code === 0 ? remote.stdout.trim() : "unknown";
  return { tag, commit, repository };
}

function todayIn(timezone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return null;
  }
}

/** Checks that need no writes. Returns the problems; an empty list means setup may start. */
async function preflight(o: SetupOptions, vault: string, run: Runner) {
  const problems: string[] = [];
  const notes: string[] = [];
  const template = join(o.source, "template");
  if (!existsSync(join(template, ".lares/app/cli/src/main.ts")))
    problems.push(`${o.source} is not a Lares release checkout (no template/.lares/app).`);
  const release = await sourceRelease(o.source, run);
  if (release.tag === "")
    problems.push(`${o.source} is not at a release tag. /setup installs tagged releases only, never main.`);
  const version = release.tag.replace(/^v/, "");
  if (release.tag !== "" && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version))
    problems.push(`Tag ${release.tag} is not a semver release tag (vX.Y.Z).`);

  const appPackage = readOrNull(join(template, ".lares/app/package.json"));
  const pinned = appPackage === null ? null : (/"packageManager":\s*"bun@([^"]+)"/.exec(appPackage)?.[1] ?? null);
  if (pinned === null) problems.push("The release does not pin a Bun version (template/.lares/app/package.json).");
  else if (pinned !== Bun.version)
    problems.push(
      `This release pins Bun ${pinned}, but Bun ${Bun.version} is running. Install Bun ${pinned} and retry.`,
    );

  if (!NAME.test(o.name)) problems.push(`Vault name "${o.name}" must be lowercase words joined by hyphens.`);
  if (todayIn(o.timezone) === null)
    problems.push(`Unknown timezone "${o.timezone}" (use an IANA name such as Europe/Madrid).`);
  if (o.date !== undefined && !isValidDate(o.date)) problems.push(`--date must be YYYY-MM-DD: ${o.date}`);
  if (o.use !== undefined && !isVaultUse(o.use))
    problems.push(`Unknown use "${o.use}" (known: ${VAULT_USES.join(", ")}).`);
  if (o.language !== undefined && !LANGUAGE_TAG.test(o.language))
    problems.push(`Language "${o.language}" must be a language tag such as en, es or pt-BR.`);
  if (o.backup !== undefined && !(BACKUP_MODES as readonly string[]).includes(o.backup))
    problems.push(`Unknown backup choice "${o.backup}" (known: ${BACKUP_MODES.join(", ")}).`);
  for (const module of o.modules)
    if (!existsSync(join(o.source, "modules", module, "module.yaml"))) problems.push(`Unknown module "${module}".`);
  for (const agent of o.agents)
    if (!(AGENTS as readonly string[]).includes(agent))
      problems.push(`Unknown agent "${agent}" (known: ${AGENTS.join(", ")}).`);

  if (existsSync(vault) && readdirSync(vault).length > 0)
    problems.push(`${vault} already exists and is not empty. /setup only creates new vaults.`);
  const parent = dirname(vault);
  if (!existsSync(parent)) problems.push(`The parent folder ${parent} does not exist.`);
  else {
    for (const finding of await locationFindings(defaultSafetyContext(parent, null, run), parent)) {
      (finding.severity === "error" ? problems : notes).push(`${finding.code}: ${finding.message}`);
    }
  }
  const identity = await run(["git", "var", "GIT_COMMITTER_IDENT"], {
    cwd: existsSync(parent) ? parent : process.cwd(),
  });
  if (identity === null) problems.push("git could not be run. Install Git and retry.");
  else if (identity.code !== 0)
    problems.push("Git has no user identity. Set it with `git config --global user.name` and `user.email`.");
  return { problems, notes, release: { ...release, version }, pinned: pinned ?? "" };
}

/** A relative symlink to a skill folder, or a pointer folder where symlinks are unavailable. */
function linkSkill(vault: string, agentDir: string, skill: string, skillText: string): string {
  const link = join(vault, agentDir, skill);
  mkdirSync(dirname(link), { recursive: true });
  try {
    symlinkSync(relative(dirname(link), join(vault, ".lares/skills", skill)), link, "dir");
    return "linked";
  } catch {
    const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(skillText)?.[0] ?? "";
    writeFile(
      join(link, "SKILL.md"),
      `${front}\nRead and follow \`.lares/skills/${skill}/SKILL.md\` in the vault root.\n`,
    );
    return "pointer";
  }
}

export async function setup(o: SetupOptions): Promise<CommandResult> {
  // The install is pinned to the commit the owner's agent reviewed (ADR 0021), so it is required up front.
  if (o.commit === undefined || !OBJECT_ID.test(o.commit))
    return {
      code: 2,
      out: "Supply --commit <the full release commit SHA you reviewed> (setup/SETUP.md, step 4). Nothing was written.",
    };
  const run = o.run ?? runProcess;
  const source = resolve(o.source);
  const vault = resolve(o.vault);
  const pre = await preflight({ ...o, source }, vault, run);
  if (pre.problems.length > 0)
    return {
      code: 2,
      out: ["Setup did not start; nothing was written:", ...pre.problems.map((p) => `- ${p}`)].join("\n"),
    };
  let cache: ReleaseCache | undefined;
  try {
    cache = new ReleaseCache(vault);
    const tag = o.tag ?? pre.release.tag;
    const commit = cache.fetch(source, tag, true);
    cache.checkTag(tag, commit, o.commit);
    if (commit !== pre.release.commit) throw new Error("The checkout is not at the requested release.");
    const files = cache.files(commit, [
      "template/.lares",
      "template/vault",
      "migrations",
      ...o.modules.map((name) => {
        if (!NAME.test(name)) throw new Error("Invalid module name.");
        return `modules/${name}`;
      }),
    ]);
    const input = join(cache.dir, "source");
    mkdirSync(input);
    for (const [path, file] of files) putImage(input, path, file);
    const packageFile = files.get("template/.lares/app/package.json");
    const manager = JSON.parse(packageFile?.bytes.toString("utf8") ?? "null") as { packageManager?: string } | null;
    if (manager?.packageManager !== `bun@${Bun.version}`)
      throw new Error("Run setup with the Bun version pinned by this release.");
    const target = files.get(`migrations/${tag}.md`);
    if (target === undefined) throw new Error(`The release is missing migrations/${tag}.md.`);
    const date = o.date ?? todayIn(o.timezone);
    if (date === null) throw new Error("Cannot determine the install date.");
    const binDir = resolve(o.binDir ?? join(homedir(), ".local/bin"));
    const plan = reviewPlan(
      `Set up vault from ${tag}`,
      [
        `Release ${tag} at commit ${commit} (reviewed before this plan)`,
        vault,
        o.name,
        o.timezone,
        `use: ${o.use ?? "personal"}, language: ${o.language ?? "en"}, backup: ${o.backup ?? "decide later"}`,
        date,
        binDir,
        ...o.agents,
        ...o.modules,
      ],
      [...files]
        .filter(([path]) => /^(?:template\/|modules\/)/.test(path))
        .map(([path, file]) => ({
          path: path.replace(/^template\/(?:vault\/)?/, ""),
          before: null,
          after: file,
        })),
      [target.bytes.toString("utf8")],
    );
    if (!(await (o.confirm ?? terminalConfirm)(plan)))
      throw new Error("Terminal confirmation was declined or unavailable.");
    if (o.backup === "none") {
      const message = [
        "You chose no backup. This machine will hold the only copy of the vault:",
        "a lost, stolen or broken disk, or a mistaken delete, loses it for good.",
        "Doctor will keep warning about it. `lares backup init` adds a backup at any time.",
      ].join("\n");
      if (!(await (o.confirmTyped ?? confirmTyped)(message, NO_BACKUP_PHRASE)))
        throw new Error("No backup was not confirmed in the terminal. Nothing was written.");
    }
    if (existsSync(vault) && readdirSync(vault).length > 0) throw new Error("The target now contains files.");
    const repository = upstreamUrl(pre.release.repository) ? pre.release.repository : "unknown";
    return await installSetup(
      { ...o, source: input, date, binDir },
      vault,
      { ...pre, release: { repository, tag, commit, version: tag.slice(1) } },
      run,
    );
  } catch (error) {
    return { code: 2, out: error instanceof Error ? error.message : "Setup stopped." };
  } finally {
    cache?.close();
  }
}

async function installSetup(
  o: SetupOptions,
  vault: string,
  pre: Awaited<ReturnType<typeof preflight>>,
  run: Runner,
): Promise<CommandResult> {
  const log: string[] = [...pre.notes.map((n) => `note: ${n}`)];
  const step = (line: string) => log.push(`✓ ${line}`);
  const fail = (what: string, detail: string) => ({
    code: 1,
    out: [...log, `✗ ${what}: ${detail}`, `Setup stopped. The partial vault is at ${vault}; nothing was deleted.`].join(
      "\n",
    ),
  });
  const date = o.date ?? todayIn(o.timezone) ?? "";
  const upstream = new Map<string, string>(); // vault path → upstream content, for upstream.lock
  const template = join(o.source, "template");

  // 1. Framework: template/.lares → .lares (kept byte-for-byte, executable bits included).
  // Build output in a developer's checkout is never copied (a release checkout has none).
  for (const rel of walk(join(template, ".lares"), "", (path) => isInstalledOrBuilt(`.lares/${path}`))) {
    const from = join(template, ".lares", rel);
    const to = join(vault, ".lares", rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    if (process.platform !== "win32") chmodSync(to, statSync(from).mode & 0o777);
    const path = `.lares/${rel}`;
    if (isLockable(path)) upstream.set(path, readFileSync(from, "utf8"));
  }
  step("framework copied to .lares/");

  // 2. Modules, through the same planner the demo vault uses.
  const moduleSchema = JSON.parse(
    readFileSync(join(template, ".lares/schemas/framework/module.schema.json"), "utf8"),
  ) as unknown;
  const entries: { name: string; version: string; source: string }[] = [];
  const areas: string[] = [];
  for (const module of o.modules) {
    const root = join(o.source, "modules", module);
    const files = new Map(walk(root).map((rel) => [rel, readFileSync(join(root, rel), "utf8")] as const));
    const result = planModuleInstall(files, moduleSchema, new Set(), "upstream", {
      "install-date": date,
      "vault-name": o.name,
    });
    if (!result.ok) return fail(`module ${module}`, result.problems.join("; "));
    for (const file of result.plan.files) {
      writeFile(join(vault, file.path), file.text);
      if (file.kind === "framework") upstream.set(file.path, file.text);
    }
    entries.push(result.plan.manifestEntry);
    areas.push(`| [\`areas/${module}/\`](areas/${module}/AGENTS.md) | ${result.plan.module.name}: see its AGENTS.md |`);
  }
  step(`modules installed: ${o.modules.length > 0 ? o.modules.join(", ") : "none"}`);

  // 3. The vault's own starting files (user-owned): router, registries, profile, .gitignore.
  const use = o.use ?? "personal";
  const language = o.language ?? "en";
  const vars = {
    "vault-name": o.name,
    "install-date": date,
    areas: areas.length > 0 ? areas.join("\n") : "| (none yet) | Create an area when its first fact arrives |",
    ...useTemplateVars(use, language),
  };
  for (const rel of walk(join(template, "vault")))
    writeFile(join(vault, rel), fillTemplate(readFileSync(join(template, "vault", rel), "utf8"), vars));
  const manifest = [
    `lares: ${pre.release.version}`,
    `bun: ${pre.pinned}`,
    "vault:",
    `  name: ${o.name}`,
    `  timezone: ${o.timezone}`,
    `  use: ${use}`,
    `  language: ${language}`,
    entries.length === 0 ? "modules: []" : "modules:",
    ...entries.flatMap((e) => [`  - name: ${e.name}`, `    version: ${e.version}`, `    source: ${e.source}`]),
    ...(o.backup === undefined
      ? []
      : ["backup:", `  mode: ${o.backup}`, ...(o.backup === "none" ? [`  confirmed: ${date}`] : [])]),
  ].join("\n");
  writeFile(join(vault, ".lares/manifest.yaml"), `${manifest}\n`);
  step("vault files and manifest.yaml written");

  // 4. Dependencies from the release's lockfile only.
  const install = await run(["bun", "install", "--frozen-lockfile"], { cwd: join(vault, ".lares/app") });
  if (install === null || install.code !== 0)
    return fail("bun install --frozen-lockfile", (install?.stderr ?? "bun could not be run").trim());
  step("dependencies installed (frozen lockfile)");

  // 5. Git: a repository with no remote, and the hooks.
  const init = await run(["git", "-c", "init.defaultBranch=main", "init", "-q"], { cwd: vault });
  if (init === null || init.code !== 0) return fail("git init", init?.stderr ?? "");
  const hooks = await installHooks(vault, run);
  if (hooks.code !== 0) return fail("hooks", hooks.out);
  step("Git repository created (no remote), hooks installed");

  // 6. Agent adapters and skill links (Q-002).
  const skills = walk(join(vault, ".lares/skills"))
    .filter((p) => p.endsWith("/SKILL.md"))
    .map((p) => p.split("/")[0] as string);
  for (const agent of o.agents) {
    const [config, target, skillDir] =
      agent === "claude-code"
        ? [".lares/adapters/claude-code/settings.json", ".claude/settings.json", ".claude/skills"]
        : [".lares/adapters/codex/hooks.json", ".codex/hooks.json", ".agents/skills"];
    writeFile(join(vault, target), readFileSync(join(vault, config), "utf8"));
    const kinds = skills.map((s) =>
      linkSkill(vault, skillDir, s, readFileSync(join(vault, ".lares/skills", s, "SKILL.md"), "utf8")),
    );
    step(
      `${agent}: ${target}, ${skills.length} skills in ${skillDir}/${kinds.includes("pointer") ? " (pointer folders)" : ""}`,
    );
  }

  // 7. upstream.lock: what this release installed, at the exact reviewed commit (written only here, by /upgrade
  // and by /reset-app).
  writeUpstreamLock(
    vault,
    { repository: pre.release.repository, tag: pre.release.tag, commit: pre.release.commit },
    upstream,
  );
  step(`upstream.lock written (${pre.release.tag} at ${pre.release.commit}, ${upstream.size} files)`);

  // 8. `lares` on PATH: a forwarder to the vault's shim.
  const binDir = resolve(o.binDir ?? join(homedir(), ".local/bin"));
  const forwarder = join(binDir, hostPlatform() === "win32" ? "lares.cmd" : "lares");
  const body =
    hostPlatform() === "win32"
      ? `@echo off\r\n"${join(vault, ".lares", "bin", "lares.cmd")}" %*\r\n`
      : `#!/bin/sh\n# lares forwarder written by /setup for ${vault}\nexec "${vault}/.lares/bin/lares" "$@"\n`;
  const existing = readOrNull(forwarder);
  if (existing !== null && existing !== body)
    log.push(`note: ${forwarder} already exists and was left unchanged; it does not point at this vault.`);
  else {
    writeFile(forwarder, body, 0o755);
    step(
      `lares forwarder: ${forwarder}${isAbsolute(binDir) && !(process.env["PATH"] ?? "").split(":").includes(binDir) ? ` (add ${binDir} to PATH)` : ""}`,
    );
  }

  // 9. Doctor, then the first commit (through the Git floor).
  const checked = await doctor({ vault, json: false, run });
  if (checked.code !== 0) return fail("lares doctor", checked.out);
  step("lares doctor: no errors");
  const add = await run(["git", "add", "-A"], { cwd: vault });
  const commit =
    add?.code === 0
      ? await run(["git", "commit", "-q", "-m", `lares: new vault from ${pre.release.tag}`], { cwd: vault })
      : add;
  if (commit === null || commit.code !== 0)
    return fail("first commit", `${commit?.stdout ?? ""}${commit?.stderr ?? ""}`.trim());
  step("first commit");

  const next = [
    "",
    `Vault ready: ${vault}`,
    ...(o.agents.includes("codex")
      ? [
          "Codex: open Codex in the vault, trust the project, then run /hooks and review and trust each Lares hook (they run only after that).",
        ]
      : []),
    o.backup === "none"
      ? "Backups: none, by your choice. This machine is the only copy; `lares backup init` adds one at any time."
      : `Next: configure ${o.backup === "local" ? "a local or external disk backup" : "encrypted backups"} (Restic) before storing real data.`,
    `Suggested areas for ${useProfile(use).label.toLowerCase()} use are listed in AGENTS.md; create each when its first fact arrives.`,
  ];
  return { code: 0, out: [...log, ...next].join("\n") };
}

/** Parses `lares setup` flags. */
export function parseSetupArgs(argv: readonly string[]): SetupOptions | { error: string } {
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const match =
      /^--(source|vault|name|timezone|use|language|backup|modules|agents|bin-dir|date|commit|tag)(?:=(.*))?$/.exec(arg);
    if (match === null) return { error: `Unexpected argument: ${arg}` };
    const value = match[2] ?? argv[++i];
    if (value === undefined) return { error: `--${match[1]} needs a value` };
    values[match[1] as string] = value;
  }
  for (const required of ["source", "vault", "name", "timezone"])
    if (values[required] === undefined) return { error: `--${required} is required` };
  const list = (v: string | undefined) => (v === undefined || v === "" ? [] : v.split(",").map((s) => s.trim()));
  return {
    source: values["source"] as string,
    vault: values["vault"] as string,
    name: values["name"] as string,
    timezone: values["timezone"] as string,
    use: values["use"] as VaultUse | undefined,
    language: values["language"],
    backup: values["backup"] as BackupMode | undefined,
    modules: list(values["modules"]),
    agents: list(values["agents"]) as Agent[],
    commit: values["commit"],
    tag: values["tag"],
    binDir: values["bin-dir"],
    date: values["date"],
  };
}
