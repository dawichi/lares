/**
 * `lares setup` (LARES-031, journey J1): the scripted part of /setup. The agent runs the interview from
 * setup/SETUP.md, fetches a release tag into a cache outside any vault, and runs this command from that
 * checkout. It checks everything before writing anything, then builds the vault:
 *
 *   template/.lares → .lares (framework, locked)      template/vault → vault root (user files)
 *   modules → planner (framework locked, scaffold)     manifest.yaml, bun install, git init (no remote),
 *   hooks, agent adapters, skill links, upstream.lock, the `lares` launcher on PATH, doctor, first commit.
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
  compileJsonSchema,
  type DashboardUi,
  fillTemplate,
  isInstalledOrBuilt,
  isLockable,
  isValidDate,
  isVaultUse,
  LANGUAGE_TAG,
  NO_BACKUP_PHRASE,
  parseDashboardUi,
  parseYamlMapping,
  planModuleInstall,
  satisfies,
  stringifyYamlMapping,
  useProfile,
  useTemplateVars,
  VAULT_USES,
  type VaultUse,
  validAppName,
} from "@lares/core";
import { confirmTyped } from "./backup-platform.ts";
import { type ChangePlan, type Confirm, reviewPlan, terminalConfirm } from "./change-plan.ts";
import { type CommandResult, doctor } from "./doctor.ts";
import { putImage } from "./evolution-files.ts";
import { installHooks } from "./git-floor.ts";
import { writeUpstreamLock } from "./lock.ts";
import {
  COMMIT_TIMEOUT_MS,
  failureReason,
  INSTALL_TIMEOUT_MS,
  PROBE_TIMEOUT_MS,
  type Runner,
  runProcess,
} from "./process.ts";
import { OBJECT_ID, ReleaseCache, upstreamUrl } from "./release.ts";
import { defaultSafetyContext, hostPlatform, locationFindings } from "./safety.ts";

export const AGENTS = ["claude-code", "codex"] as const;
export type Agent = (typeof AGENTS)[number];

export interface SetupOptions {
  /** A checkout of an upstream release tag (the cache), never `main`. */
  readonly source: string;
  readonly vault: string;
  readonly name: string;
  readonly appName?: string;
  /** `dashboard.ui`: how the dashboard opens (ADR 0026). Absent: not recorded, the legacy behavior. */
  readonly ui?: DashboardUi | undefined;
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
  /** Where to put the `lares` launcher (default: ~/.local/bin). */
  readonly binDir?: string | undefined;
  /** The install date for scaffold files (default: today in `timezone`). */
  readonly date?: string | undefined;
  readonly run?: Runner;
  /** The release commit the owner's agent reviewed (ADR 0021); setup refuses any other commit. */
  readonly commit?: string | undefined;
  readonly tag?: string | undefined;
  readonly confirm?: Confirm;
  readonly planOnly?: boolean;
  /** Agent-assisted fresh setup only. Binds choices to a preview, not proof of human consent. */
  readonly approve?: string | undefined;
  /** Print the full file inventory and the release notes, write nothing. */
  readonly listFiles?: boolean | undefined;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Marks the `lares` launcher on PATH, so a later /setup may refresh it. */
export const LAUNCHER_MARK = "Lares launcher written by /setup";
/** The one-vault forwarder earlier betas wrote; /setup replaces it with the launcher. */
const OLD_FORWARDER = "# lares forwarder written by /setup for ";

const NOT_IN_VAULT =
  "lares: this folder is not inside a Lares vault (no .lares/manifest.yaml here or in a parent folder). cd into your vault, or pass --vault <path>.";

/**
 * Escapes text for a CMD `echo` outside quotes: `%` is doubled, and the metacharacters `^ & | < > ( )` get a caret.
 * Without it, `<path>` in a message is read as a redirection and the message is lost or a file is created.
 */
export function cmdEchoText(text: string): string {
  return text.replace(/%/g, "%%").replace(/[\^&|<>()]/g, "^$&");
}

/**
 * Whether `binDir` is one of the folders in a PATH value, by the host's rules: `:`-separated and case-sensitive
 * on POSIX; `;`-separated, optionally quoted, case-insensitive and indifferent to `/` versus `\` on Windows.
 * Trailing separators are ignored on both.
 */
export function onPath(binDir: string, pathValue: string, platform: "posix" | "win32"): boolean {
  const win = platform === "win32";
  const norm = (entry: string): string => {
    let e = entry.trim();
    if (win) e = e.replace(/^"(.*)"$/, "$1").replace(/\//g, "\\");
    const sep = win ? "\\" : "/";
    while (e.length > 1 && e.endsWith(sep) && !(win && /^[A-Za-z]:\\$/.test(e))) e = e.slice(0, -1);
    return win ? e.toLowerCase() : e;
  };
  const wanted = norm(binDir);
  return pathValue
    .split(win ? ";" : ":")
    .map(norm)
    .some((entry) => entry !== "" && entry === wanted);
}

/**
 * The `lares` launcher /setup puts on PATH. It is the same for every vault: with `--vault <path>` it runs that
 * vault's shim; otherwise it looks for `.lares/manifest.yaml` and `.lares/bin/lares` in the current folder and its
 * parents, and refuses outside a vault.
 */
export function launcherScript(platform: "posix" | "win32"): string {
  if (platform === "win32") {
    return [
      "@echo off",
      `rem ${LAUNCHER_MARK}: runs the lares of the vault you are in (or --vault).`,
      "setlocal",
      'set "dir="',
      ":args",
      'if "%~1"=="" goto walk',
      'if "%~1"=="--vault" set "dir=%~f2"',
      "shift",
      "goto args",
      ":walk",
      "if defined dir goto check",
      'set "dir=%CD%"',
      ":up",
      'if exist "%dir%\\.lares\\manifest.yaml" if exist "%dir%\\.lares\\bin\\lares.cmd" goto run',
      'for %%I in ("%dir%\\..") do set "parent=%%~fI"',
      'if /I "%parent%"=="%dir%" goto none',
      'set "dir=%parent%"',
      "goto up",
      ":check",
      'if not exist "%dir%\\.lares\\bin\\lares.cmd" goto none',
      ":run",
      'endlocal & call "%dir%\\.lares\\bin\\lares.cmd" %*',
      "exit /b %ERRORLEVEL%",
      ":none",
      `>&2 echo ${cmdEchoText(NOT_IN_VAULT)}`,
      "exit /b 2",
      "",
    ].join("\r\n");
  }
  return `#!/bin/sh
# ${LAUNCHER_MARK}: runs the lares of the vault you are in (or --vault).
vault=
prev=
for arg in "$@"; do
  if [ "$prev" = "--vault" ]; then vault=$arg; fi
  case $arg in --vault=*) vault=\${arg#--vault=} ;; esac
  prev=$arg
done
if [ -n "$vault" ]; then
  if [ -x "$vault/.lares/bin/lares" ]; then exec "$vault/.lares/bin/lares" "$@"; fi
  echo "lares: $vault is not a Lares vault (no .lares/bin/lares)." >&2
  exit 2
fi
dir=$(pwd -P)
while :; do
  if [ -f "$dir/.lares/manifest.yaml" ] && [ -x "$dir/.lares/bin/lares" ]; then exec "$dir/.lares/bin/lares" "$@"; fi
  [ "$dir" = "/" ] && break
  dir=$(dirname "$dir")
done
echo "${NOT_IN_VAULT}" >&2
exit 2
`;
}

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

/** The install command for the chosen dashboard mode: `none` installs only the CLI and core workspaces (ADR 0026). */
export function installCommand(ui: DashboardUi | undefined): string[] {
  return ui === "none"
    ? ["bun", "install", "--frozen-lockfile", "--filter", "@lares/cli", "--filter", "@lares/core"]
    : ["bun", "install", "--frozen-lockfile"];
}

/** What the chosen `dashboard.ui` means for the owner, shown in the preview that the approval digest binds. */
function dashboardUiSummary(ui: DashboardUi | undefined): string {
  switch (ui) {
    case undefined:
      return "not recorded (legacy behavior; no dashboard.ui in manifest.yaml)";
    case "none":
      return "none: no dashboard; dashboard packages are not installed and no UI is built; recorded as dashboard.ui: none";
    case "web":
      return "web: recorded as dashboard.ui: web; the full install runs, and a UI build is a separate approved step; nothing is launched";
    case "desktop":
      return "desktop: recorded as dashboard.ui: desktop; the full install runs, and a desktop build is a separate approved step; nothing is launched";
  }
}

/**
 * The setup confirmation, on one screen: what is created, from which release, with which choices, and what it does
 * outside the vault. The digest covers every file (the full inventory: `--list-files`).
 */
export function setupSummary(
  o: SetupOptions & { readonly binDir: string },
  vault: string,
  tag: string,
  commit: string,
  plan: ChangePlan,
): string {
  const count = (test: (path: string) => boolean) => plan.changes.filter((c) => test(c.path)).length;
  const framework = count((p) => p.startsWith(".lares/"));
  const modules = count((p) => p.startsWith("modules/"));
  const backup =
    o.backup === undefined
      ? "decide later (`lares backup init`, `lares backup external` or `lares backup none`)"
      : o.backup === "none"
        ? "none: you type a confirmation next; this machine will be the only copy"
        : o.backup === "external"
          ? "external: backups you run outside Lares (another tool, the OS or a service); Lares can't verify them and doctor says so"
          : `${o.backup}: after setup, you add a target with \`lares backup init\``;
  return [
    `Set up a new Lares vault from ${tag} (commit ${commit.slice(0, 12)})`,
    `  Destination   ${vault} (a new folder)`,
    `  App           ${o.appName ?? "Lares"} (display name only)`,
    `  Dashboard     ${dashboardUiSummary(o.ui)}`,
    `  Vault         ${o.name}, use ${o.use ?? "personal"}, language ${o.language ?? "en"}, timezone ${o.timezone}`,
    `  Agents        ${o.agents.length > 0 ? o.agents.join(", ") : "none"}`,
    `  Modules       ${o.modules.length > 0 ? o.modules.join(", ") : "none"}`,
    `  Backup        ${backup}`,
    `  Files         ${plan.changes.length}: ${framework} framework (.lares/), ${modules} from modules, ${plan.changes.length - framework - modules} vault files. Full list: add --list-files`,
    "Outside the vault",
    `  Network       ${installCommand(o.ui).join(" ")} downloads the release's pinned packages`,
    `  Writes        the lares launcher in ${o.binDir}, and Bun's package cache`,
    "  Credentials   none now; a backup password is stored only when you run `lares backup init`",
    "  Scheduled     none now; `lares backup schedule` writes a daily job that you activate",
    "  Git           a new repository with no remote; nothing is pushed",
    "",
    `Plan digest: ${plan.digest}`,
    o.backup === "local" || o.backup === "offsite" || o.backup === "external"
      ? `You can approve this plan in chat with your agent or use your own terminal.\nAgent after approval: --approve setup:${plan.digest}`
      : "Run setup in your own terminal for this backup choice.",
  ].join("\n");
}

/** The vault's manifest.yaml as a value (written with the YAML library, never by hand). */
export function manifestValue(
  o: SetupOptions,
  version: string,
  bun: string,
  date: string,
  modules: readonly { readonly name: string; readonly version: string; readonly source: string }[],
): Record<string, unknown> {
  return {
    lares: version,
    bun,
    vault: { name: o.name, timezone: o.timezone, use: o.use ?? "personal", language: o.language ?? "en" },
    ...(o.appName === undefined && o.ui === undefined
      ? {}
      : {
          dashboard: {
            ...(o.appName === undefined ? {} : { app_name: o.appName }),
            ...(o.ui === undefined ? {} : { ui: o.ui }),
          },
        }),
    modules: modules.map((m) => ({ name: m.name, version: m.version, source: m.source })),
    ...(o.backup === undefined
      ? {}
      : {
          backup: { mode: o.backup, ...(o.backup === "none" || o.backup === "external" ? { confirmed: date } : {}) },
        }),
  };
}

/** Problems with a manifest value against the release's own manifest schema (the one doctor uses). */
export function manifestProblems(source: string, manifest: Record<string, unknown>): string[] {
  const text = readOrNull(join(source, "template/.lares/schemas/framework/manifest.schema.json"));
  let compiled: ReturnType<typeof compileJsonSchema>;
  try {
    compiled = compileJsonSchema(text === null ? null : JSON.parse(text));
  } catch {
    return ["the release's manifest schema can't be read"];
  }
  if (!compiled.ok) return [`the release's manifest schema is invalid: ${compiled.message}`];
  const reread = parseYamlMapping(stringifyYamlMapping(manifest));
  if (!reread.ok) return [reread.message];
  return compiled.schema.validate(reread.value).map((v) => `${v.pointer || "/"}: ${v.message}`);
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

  if (o.appName !== undefined && !validAppName(o.appName))
    problems.push(
      "Invalid app name. Use 1–48 letters, digits, spaces, underscores or hyphens, starting with a letter or digit.",
    );
  if (o.ui !== undefined && !parseDashboardUi({ dashboard: { ui: o.ui } }).ok)
    problems.push("Invalid --ui. Use one of: none, web, desktop.");
  if (!NAME.test(o.name)) problems.push(`Vault name "${o.name}" must be lowercase words joined by hyphens.`);
  // The manifest this setup would write must pass the release's schema, before anything is written.
  else if (release.tag !== "" && todayIn(o.timezone) !== null)
    for (const problem of manifestProblems(o.source, manifestValue(o, version, pinned ?? "0.0.0", "2000-01-01", [])))
      problems.push(`manifest.yaml would be invalid: ${problem}`);
  if (todayIn(o.timezone) === null)
    problems.push(`Unknown timezone "${o.timezone}" (use an IANA name such as Europe/Madrid).`);
  if (o.date !== undefined && !isValidDate(o.date)) problems.push(`--date must be YYYY-MM-DD: ${o.date}`);
  if (o.use !== undefined && !isVaultUse(o.use))
    problems.push(`Unknown use "${o.use}" (known: ${VAULT_USES.join(", ")}).`);
  if (o.language !== undefined && !LANGUAGE_TAG.test(o.language))
    problems.push(`Language "${o.language}" must be a language tag such as en, es or pt-BR.`);
  if (o.backup !== undefined && !(BACKUP_MODES as readonly string[]).includes(o.backup))
    problems.push(`Unknown backup choice "${o.backup}" (known: ${BACKUP_MODES.join(", ")}).`);
  for (const module of o.modules) {
    const text = NAME.test(module) ? readOrNull(join(o.source, "modules", module, "module.yaml")) : null;
    if (text === null) {
      problems.push(`Unknown module "${module}".`);
      continue;
    }
    // Compatibility before anything is written: the module must accept this release's version.
    const parsed = parseYamlMapping(text);
    const range = parsed.ok ? parsed.value["lares"] : undefined;
    const fits = typeof range === "string" && release.tag !== "" ? satisfies(version, range) : null;
    if (typeof range !== "string") problems.push(`Module "${module}" has no valid lares version range.`);
    else if (fits === false)
      problems.push(`Module "${module}" supports Lares ${range}, not ${version}. Choose another release or module.`);
    else if (fits === null && release.tag !== "")
      problems.push(`Module "${module}" has an invalid lares version range: ${range}.`);
  }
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
      out: "Supply --commit <the full release commit SHA you reviewed> (setup/SETUP.md, step 3). Nothing was written.",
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
    const repository = upstreamUrl(pre.release.repository) ? pre.release.repository : "unknown";
    const plan = reviewPlan(
      `Set up vault from ${tag}`,
      [
        `Release ${tag} at commit ${commit} (reviewed before this plan)`,
        vault,
        o.name,
        JSON.stringify({ appName: o.appName }),
        `dashboard.ui: ${o.ui ?? "not recorded"}; install: ${installCommand(o.ui).join(" ")}`,
        o.timezone,
        `use: ${o.use ?? "personal"}, language: ${o.language ?? "en"}, backup: ${o.backup ?? "decide later"}`,
        date,
        binDir,
        repository,
        JSON.stringify(o.agents),
        JSON.stringify(o.modules),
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
    if (o.listFiles === true)
      return { code: 0, out: `${plan.summary}\n\nNothing was written (--list-files). Run without it to set up.` };
    const short = setupSummary({ ...o, binDir }, vault, tag, commit, plan);
    if (o.planOnly) return { code: 0, out: `${short}\nPreview only. Nothing was written.` };
    if (o.approve !== undefined) {
      if (o.backup !== "local" && o.backup !== "offsite" && o.backup !== "external")
        throw new Error(
          "Agent-assisted setup requires a local, offsite or external backup choice. Use your terminal otherwise.",
        );
      if (o.approve !== `setup:${plan.digest}`)
        throw new Error(
          "Setup plan changed or approval is invalid. Review a new --plan before retrying. Nothing was written.",
        );
    } else if (!(await (o.confirm ?? terminalConfirm)({ ...plan, summary: short })))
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
    out: [
      ...log,
      `✗ ${what}: ${detail}`,
      `Setup stopped. The partial vault is at ${vault}; nothing was deleted.`,
      'To retry: move that folder aside (or delete it yourself), then run the same setup command again. Setup only creates new vaults (setup/SETUP.md, "If setup stops").',
    ].join("\n"),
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
  const manifest = manifestValue(o, pre.release.version, pre.pinned, date, entries);
  const invalid = manifestProblems(o.source, manifest);
  if (invalid.length > 0) return fail("manifest.yaml", invalid.join("; "));
  writeFile(join(vault, ".lares/manifest.yaml"), stringifyYamlMapping(manifest));
  step("brain files and manifest.yaml written");

  // 4. Dependencies from the release's lockfile only.
  const installCmd = installCommand(o.ui);
  const install = await run(installCmd, { cwd: join(vault, ".lares/app"), timeoutMs: INSTALL_TIMEOUT_MS });
  if (install === null || install.code !== 0)
    return fail(installCmd.join(" "), failureReason(installCmd, install, INSTALL_TIMEOUT_MS));
  step("dependencies installed (frozen lockfile)");

  // 5. Git: a repository with no remote, and the hooks.
  const init = await run(["git", "-c", "init.defaultBranch=main", "init", "-q"], { cwd: vault });
  if (init === null || init.code !== 0) return fail("git init", failureReason(["git", "init"], init, PROBE_TIMEOUT_MS));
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

  // 8. `lares` on PATH: one launcher for every vault. It finds the vault from the current folder (or --vault)
  // and runs that vault's shim; hooks and scheduled backups call the absolute shim instead.
  const binDir = resolve(o.binDir ?? join(homedir(), ".local/bin"));
  const win = hostPlatform() === "win32";
  const onHostPath = onPath(binDir, process.env["PATH"] ?? "", win ? "win32" : "posix");
  const forwarder = join(binDir, win ? "lares.cmd" : "lares");
  const body = launcherScript(win ? "win32" : "posix");
  const existing = readOrNull(forwarder);
  if (existing !== null && existing !== body && !existing.includes(LAUNCHER_MARK) && !existing.includes(OLD_FORWARDER))
    log.push(`note: ${forwarder} already exists and is not a Lares launcher; it was left unchanged.`);
  else {
    writeFile(forwarder, body, 0o755);
    step(`lares launcher: ${forwarder}${isAbsolute(binDir) && !onHostPath ? ` (add ${binDir} to PATH)` : ""}`);
  }

  // 9. Doctor, then the first commit (through the Git floor).
  const checked = await doctor({ vault, json: false, run });
  if (checked.code !== 0) return fail("lares doctor", checked.out);
  step("lares doctor: no errors");
  const add = await run(["git", "add", "-A"], { cwd: vault, timeoutMs: COMMIT_TIMEOUT_MS });
  if (add === null || add.code !== 0)
    return fail("git add", failureReason(["git", "add", "-A"], add, COMMIT_TIMEOUT_MS));
  const commitCmd = ["git", "commit", "-q", "-m", `lares: new vault from ${pre.release.tag}`];
  const commit = await run(commitCmd, { cwd: vault, timeoutMs: COMMIT_TIMEOUT_MS });
  if (commit === null || commit.code !== 0)
    return fail("first commit", failureReason(["git", "commit"], commit, COMMIT_TIMEOUT_MS));
  step("first commit");

  const next = [
    "",
    `Brain ready: ${vault}`,
    ...(o.agents.includes("codex")
      ? [
          "Codex: open Codex in the brain folder, trust the project, then run /hooks and review and trust each Lares hook (they run only after that).",
        ]
      : []),
    o.backup === "none"
      ? "Backups: none, by your choice. This machine is the only copy; `lares backup init` adds one at any time."
      : o.backup === "external"
        ? "Backups: managed outside Lares, by your choice. Lares can't verify them and doctor says so. Set them up and test a restore before storing real data; `lares backup external --description <text>` records what makes them, and `lares backup init` switches to Lares-managed backups."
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
      /^--(source|vault|name|app-name|ui|timezone|use|language|backup|modules|agents|bin-dir|date|commit|tag|approve)(?:=(.*))?$/.exec(
        arg,
      );
    if (arg === "--list-files" || arg === "--plan") {
      values[arg.slice(2)] = "1";
      continue;
    }
    if (match === null) return { error: `Unexpected argument: ${arg}` };
    const value = match[2] ?? argv[++i];
    if (value === undefined || value.startsWith("--")) return { error: `--${match[1]} needs a value` };
    if (values[match[1] as string] !== undefined) return { error: `Duplicate argument: --${match[1]}` };
    values[match[1] as string] = value;
  }
  if (["plan", "list-files", "approve"].filter((key) => values[key] !== undefined).length > 1)
    return { error: "Choose only one of --plan, --list-files or --approve." };
  if (values["approve"] !== undefined && !/^setup:[a-f0-9]{64}$/.test(values["approve"]))
    return { error: "Expected --approve setup:<full plan digest>." };
  for (const required of ["source", "vault", "name", "timezone"])
    if (values[required] === undefined) return { error: `--${required} is required` };
  let ui: DashboardUi | undefined;
  if (values["ui"] !== undefined) {
    const parsed = parseDashboardUi({ dashboard: { ui: values["ui"] } });
    if (!parsed.ok) return { error: "--ui must be one of: none, web, desktop." };
    ui = parsed.ui;
  }
  const list = (v: string | undefined) => (v === undefined || v === "" ? [] : v.split(",").map((s) => s.trim()));
  return {
    source: values["source"] as string,
    vault: values["vault"] as string,
    name: values["name"] as string,
    ...(values["app-name"] === undefined ? {} : { appName: values["app-name"] }),
    ...(ui === undefined ? {} : { ui }),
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
    ...(values["plan"] === "1" ? { planOnly: true } : {}),
    ...(values["approve"] !== undefined ? { approve: values["approve"] } : {}),
    ...(values["list-files"] === "1" ? { listFiles: true } : {}),
  };
}
