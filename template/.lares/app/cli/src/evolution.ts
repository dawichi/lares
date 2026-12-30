import { existsSync, lstatSync, mkdirSync, realpathSync, rmdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { type DashboardUi, MANIFEST_PATH, parseDashboardUi, parseYamlMapping } from "@lares/core";
import { type Change, type ChangePlan, type Confirm, reviewPlan, reviewText, terminalConfirm } from "./change-plan.ts";
import { dashboardBinary, dashboardCargoBuild, foreground } from "./dashboard.ts";
import { markBuild, startBuild } from "./dashboard-build.ts";
import type { CommandResult } from "./doctor.ts";
import { appFiles, putImage, readImage, safeLocation, sameImage } from "./evolution-files.ts";
import { appLocation, installMacApp } from "./macos-app.ts";
import { INSTALL_TIMEOUT_MS, type Runner, runProcess } from "./process.ts";
import { ReleaseCache } from "./release.ts";
import { resetChanges } from "./reset-app.ts";
import { installCommand } from "./setup.ts";
import { checkedBase, loadLock, loadManifest, lockChange, upgradeChanges } from "./upgrade.ts";

type Operation = "upgrade" | "reset-app";
export const EVOLUTION_USAGE = `Usage:
  lares upgrade plan|apply --tag vX.Y.Z [--vault <vault>] [--source <release checkout>]
  lares reset-app plan|apply [--full | --path <path> ... | --feature <heading> ...] [--vault <vault>] [--source <release checkout>]
  Apply with --approve ordinary:<full digest> for ordinary changes or --terminal for security-relevant changes.
  The desktop dashboard (Rust) is rebuilt only when this vault has it built, or with --desktop.
  With dashboard.ui in manifest.yaml: none installs only the CLI and core packages and builds nothing; web builds the UI only; desktop follows the rule above. --desktop is refused for none and web.`;

export interface EvolutionOptions {
  readonly operation: Operation;
  readonly apply: boolean;
  readonly vault: string;
  readonly tag?: string;
  readonly source?: string;
  readonly approve?: string;
  readonly terminal: boolean;
  /** Build the desktop dashboard even if this vault has no built one. */
  readonly desktop?: boolean;
  readonly full: boolean;
  readonly paths: readonly string[];
  readonly features: readonly string[];
}

export function parseEvolution(operation: Operation, args: readonly string[], cwd: string): EvolutionOptions {
  const sub = args[0];
  if (sub !== "plan" && sub !== "apply") throw new Error(EVOLUTION_USAGE);
  const values = new Map<string, string>();
  const paths: string[] = [];
  const features: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const key = args[i] ?? "";
    if (
      ![
        "--vault",
        "--tag",
        "--source",
        "--approve",
        "--terminal",
        "--desktop",
        "--full",
        "--path",
        "--feature",
      ].includes(key)
    )
      throw new Error("Unknown option. See --help.");
    if (key === "--terminal" || key === "--full" || key === "--desktop") {
      values.set(key, "");
      continue;
    }
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`${key} requires a value.`);
    if (key === "--path") paths.push(value);
    else if (key === "--feature") features.push(value);
    else if (values.has(key)) throw new Error(`${key} was supplied more than once.`);
    else values.set(key, value);
  }
  const opts = {
    operation,
    apply: sub === "apply",
    vault: values.get("--vault") ?? cwd,
    terminal: values.has("--terminal"),
    desktop: values.has("--desktop"),
    full: values.has("--full"),
    paths,
    features,
  };
  const tag = values.get("--tag");
  const source = values.get("--source");
  const approve = values.get("--approve");
  if (
    (operation === "upgrade") !== (tag !== undefined) ||
    (operation === "upgrade" && (opts.full || paths.length > 0 || features.length > 0))
  )
    throw new Error(EVOLUTION_USAGE);
  if ((!opts.apply && (opts.terminal || approve !== undefined)) || (opts.terminal && approve !== undefined))
    throw new Error(EVOLUTION_USAGE);
  if (approve !== undefined && !/^ordinary:[a-f0-9]{64}$/.test(approve))
    throw new Error("Copy the ordinary approval argument from the reviewed plan.");
  return {
    ...opts,
    ...(tag !== undefined ? { tag } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(approve !== undefined ? { approve } : {}),
  };
}

export interface EvolutionDeps {
  readonly run?: Runner;
  readonly confirm?: Confirm;
  readonly build?: (candidate: string, run: Runner) => Promise<void>;
}

const BUILD_TIMEOUT = INSTALL_TIMEOUT_MS;

async function execute(run: Runner, cmd: string[], cwd: string, reason: string, timeoutMs = 10_000) {
  const outcome = await run(cmd, { cwd, timeoutMs });
  if (outcome?.code !== 0) throw new Error(reason);
  return outcome.stdout;
}

async function cleanHead(vault: string, run: Runner): Promise<string> {
  const git = (args: string[]) => execute(run, ["git", ...args], vault, "Cannot inspect the vault's Git state.");
  if (
    !lstatSync(join(vault, ".git")).isDirectory() ||
    realpathSync((await git(["rev-parse", "--show-toplevel"])).trim()) !== vault ||
    (await git(["remote"])).trim() !== "" ||
    (await git(["config", "--get", "core.hooksPath"])).trim() !== ".lares/hooks"
  )
    throw new Error("Apply requires a standalone vault with installed Git hooks and no remote.");
  const status = await git([
    "--no-optional-locks",
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
    "--ignore-submodules=none",
  ]);
  if (status.trim() !== "") throw new Error("Commit or move outstanding vault changes before planning.");
  for (const file of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge"]) {
    if (existsSync(join(vault, ".git", file))) throw new Error("Complete the current Git operation first.");
  }
  return (await git(["rev-parse", "HEAD"])).trim();
}

/**
 * The vault's `dashboard.ui` as it will be after the plan's changes (ADR 0026). `undefined` is the legacy behavior,
 * unchanged. An explicit value that is not valid stops the operation before anything is written.
 */
function dashboardMode(vault: string, changes: readonly Change[]): DashboardUi | undefined {
  const planned = changes.find((c) => c.path === MANIFEST_PATH);
  const image = planned === undefined ? readImage(vault, MANIFEST_PATH) : planned.after;
  const manifest = parseYamlMapping(image?.bytes.toString("utf8") ?? "");
  if (!manifest.ok) throw new Error("Invalid vault manifest.");
  const mode = parseDashboardUi(manifest.value);
  if (!mode.ok)
    throw new Error(`${MANIFEST_PATH}: ${mode.message}. Fix it before upgrading or resetting; nothing was changed.`);
  return mode.ui;
}

/** What a mode means for this run. `native`: a desktop build is made; `ui`: the web UI is built. */
interface Maintenance {
  readonly ui: DashboardUi | undefined;
  readonly native: boolean;
  readonly web: boolean;
}

function maintenance(ui: DashboardUi | undefined, vault: string, options: EvolutionOptions): Maintenance {
  if (options.desktop === true && (ui === "none" || ui === "web"))
    throw new Error(
      `--desktop conflicts with dashboard.ui: ${ui}. Drop --desktop, or set dashboard.ui to desktop in a separate, reviewed change.`,
    );
  const native = ui === "none" || ui === "web" ? false : options.desktop === true || existsSync(dashboardBinary(vault));
  return { ui, native, web: ui !== "none" };
}

const MODE_CONTEXT: Record<DashboardUi, string> = {
  none: "Dashboard mode none: only the CLI and core packages are installed; no UI build, no Rust build, and any existing native build is left as it is",
  web: "Dashboard mode web: the browser UI is built; no Rust build, and any existing native build is left as it is",
  desktop: "Dashboard mode desktop: the browser UI is built",
};

/** The plan lines that bind the mode to the approval digest. Nothing is added for the legacy (absent) mode. */
function modeContext(m: Maintenance): string[] {
  return m.ui === undefined
    ? []
    : [MODE_CONTEXT[m.ui] + (m.ui === "desktop" ? `, and the desktop build is ${m.native ? "made" : "skipped"}` : "")];
}

async function install(vault: string, run: Runner, ui?: DashboardUi) {
  await execute(run, installCommand(ui), join(vault, ".lares/app"), "Frozen dependency install failed.", BUILD_TIMEOUT);
}

async function buildUi(vault: string, run: Runner, mode: Maintenance) {
  if (!mode.web) return;
  const ui = safeLocation(vault, ".lares/app/desktop/ui");
  const dist = safeLocation(vault, ".lares/app/desktop/ui/dist");
  if (existsSync(dist) && !lstatSync(dist).isDirectory())
    throw new Error("The dashboard output path is not a directory.");
  startBuild(vault, "web", mode.ui);
  await execute(run, ["bun", "run", "build"], ui, "Dashboard UI build failed.", BUILD_TIMEOUT);
  if (mode.ui !== undefined) markBuild(vault, "web", true);
}

async function buildCandidate(candidate: string, run: Runner) {
  const desktop = join(candidate, ".lares/app/desktop");
  await buildUi(candidate, run, { ui: "desktop", native: true, web: true });
  await execute(
    run,
    dashboardCargoBuild(candidate),
    desktop,
    "Desktop build failed. Check the Rust and platform requirements.",
    BUILD_TIMEOUT,
  );
}

function appCandidate(vault: string, candidate: string, changes: readonly Change[]): void {
  const replacements = new Map(changes.filter((c) => c.path.startsWith(".lares/app/")).map((c) => [c.path, c.after]));
  for (const path of new Set([...appFiles(vault), ...replacements.keys()])) {
    const file = replacements.has(path) ? (replacements.get(path) ?? null) : readImage(vault, path);
    if (file !== null) putImage(candidate, path, file);
  }
}

function checkInputs(vault: string, plan: ChangePlan) {
  for (const change of plan.changes) {
    const actual = readImage(vault, change.path, true);
    if (!sameImage(actual, change.before)) throw new Error(`The reviewed input changed: ${change.path}. Plan again.`);
  }
}

/**
 * Builds the candidate and returns the binary that this build made: any copy already in the candidate is removed
 * first, and a build that leaves none stops the apply before the vault is written.
 */
async function buildNative(candidate: string, run: Runner, build: (candidate: string, run: Runner) => Promise<void>) {
  const path = dashboardBinary(candidate)
    .slice(candidate.length + 1)
    .replaceAll("\\", "/");
  if (existsSync(dashboardBinary(candidate))) putImage(candidate, path, null);
  await build(candidate, run);
  const image = existsSync(dashboardBinary(candidate)) ? readImage(candidate, path) : null;
  if (image === null || image.bytes.length === 0)
    throw new Error("The desktop build reported success but made no dashboard binary. No vault files changed.");
  return image;
}

async function applyPlan(
  vault: string,
  plan: ChangePlan,
  head: string,
  cache: ReleaseCache,
  deps: EvolutionDeps,
  operation: Operation,
  mode: Maintenance,
) {
  const run = deps.run ?? runProcess;
  const marker = join(vault, ".git/lares-evolution");
  try {
    mkdirSync(marker);
  } catch {
    throw new Error("An apply is running or was interrupted. See the upgrade recovery guide.");
  }
  const candidate = join(cache.dir, "candidate");
  mkdirSync(candidate);
  const git = (args: string[], message: string) => execute(run, ["git", ...args], vault, message);
  const written: Change[] = [];
  let committed = false;
  try {
    appCandidate(vault, candidate, plan.changes);
    await install(candidate, run, mode.ui);
    // Rust is needed only by the desktop dashboard: build it when this vault uses it, or when asked.
    const built = mode.native ? await buildNative(candidate, run, deps.build ?? buildCandidate) : null;
    if ((await cleanHead(vault, run)) !== head) throw new Error("The vault HEAD changed. Plan again.");
    checkInputs(vault, plan);
    const paths = plan.changes.map((c) => c.path);
    // The marker is retained on an abrupt stop, with the original HEAD and exact affected paths.
    await Bun.write(join(marker, "plan.json"), JSON.stringify({ head, paths }, null, 2));
    for (const change of plan.changes) {
      if (!sameImage(readImage(vault, change.path, true), change.before)) throw new Error("A reviewed file changed.");
      putImage(vault, change.path, change.after);
      written.push(change);
    }
    await install(vault, run, mode.ui);
    if (deps.build === undefined) await buildUi(vault, run, mode);
    const shim = process.platform === "win32" ? "lares.cmd" : "lares";
    for (const check of ["contract", "safety"])
      await execute(
        run,
        [join(vault, ".lares/bin", shim), "doctor", "--only", check],
        vault,
        `Candidate failed the ${check} doctor check. The changes were rolled back.`,
      );
    await git(["add", "--", ...paths], "Could not stage the approved files.");
    const staged = (await git(["diff", "--cached", "--name-only", "--no-renames", "-z"], "Could not verify the index."))
      .split("\0")
      .filter(Boolean);
    if (staged.some((p) => !paths.includes(p))) throw new Error("Unrelated staged changes appeared during apply.");
    if (
      plan.changes.some((change) => !sameImage(readImage(vault, change.path, true), change.after)) ||
      (await git(["rev-parse", "HEAD"], "Could not verify HEAD.")).trim() !== head
    )
      throw new Error("Vault files or HEAD changed while staging. Review the recovery marker.");
    const commit = await run(["git", "commit", "-m", `lares: ${operation} (${plan.digest.slice(0, 12)})`], {
      cwd: vault,
      timeoutMs: 120_000,
    });
    if (commit?.code !== 0) throw new Error("The Git floor refused the change or the commit was interrupted.");
    committed = true;
    // Only a binary made by this run is copied into the vault.
    if (built !== null) {
      const target = dashboardBinary(vault)
        .slice(vault.length + 1)
        .replaceAll("\\", "/");
      safeLocation(vault, target);
      startBuild(vault, "desktop", mode.ui);
      putImage(vault, target, built);
      if (mode.ui !== undefined) markBuild(vault, "desktop", true);
    }
  } catch (error) {
    if (committed) {
      // The commit is final and the vault is consistent: nothing to roll back, and a recovery marker would mislead.
      await clearMarker(marker);
      throw new Error(
        `Vault ${operation} committed, but the rebuilt desktop dashboard could not be copied into the vault (${
          error instanceof Error ? error.message : "unknown error"
        }). After resolving the copy error, run \`lares dashboard --build\`, then \`lares dashboard --install-app\` if the macOS app is installed.`,
      );
    }
    // In case Git completed after a process timeout, consult HEAD before changing any committed file.
    if ((await git(["rev-parse", "HEAD"], "Interrupted apply. See the upgrade recovery guide.")).trim() === head) {
      const paths = written.map((c) => c.path);
      if (paths.length > 0) {
        if (written.some((c) => !sameImage(readImage(vault, c.path, true), c.after)))
          throw new Error("A file changed during apply. The recovery marker was kept for manual review.");
        const staged = (
          await git(["diff", "--cached", "--name-only", "--no-renames", "-z"], "Could not read the index for rollback.")
        )
          .split("\0")
          .filter((path) => paths.includes(path));
        if (staged.length > 0)
          await git(
            ["restore", "--staged", "--source=HEAD", "--", ...staged],
            "Index rollback failed. See the upgrade recovery guide.",
          );
      }
      for (const change of written.reverse()) putImage(vault, change.path, change.before);
      if (paths.length > 0) {
        await install(vault, run, mode.ui);
        if (deps.build === undefined) await buildUi(vault, run, mode);
      }
    } else if (written.length > 0) {
      throw new Error("The vault HEAD changed during apply. The recovery marker was kept for manual review.");
    }
    await clearMarker(marker);
    throw error;
  }
  await clearMarker(marker);
}

async function clearMarker(marker: string) {
  const info = Bun.file(join(marker, "plan.json"));
  if (await info.exists()) await info.delete();
  rmdirSync(marker);
}

export async function evolve(options: EvolutionOptions, deps: EvolutionDeps = {}): Promise<CommandResult> {
  let cache: ReleaseCache | undefined;
  try {
    const vault = realpathSync(resolve(options.vault));
    const lock = loadLock(vault);
    const run = deps.run ?? runProcess;
    const head = await cleanHead(vault, run);
    const source = options.source === undefined ? lock.upstream.repository : realpathSync(resolve(options.source));
    const local = options.source !== undefined;
    cache = new ReleaseCache(vault);
    let managedApp: string[] = [];
    let mode: Maintenance | undefined;
    // The mode is read from the manifest as it will be after the changes, and is part of the reviewed context.
    const review = (
      title: string,
      context: readonly string[],
      changes: readonly Change[],
      guides?: readonly string[],
    ) => {
      mode = maintenance(dashboardMode(vault, changes), vault, options);
      managedApp =
        mode.native && process.platform === "darwin" && existsSync(dashboardBinary(vault)) && appLocation(vault).managed
          ? [`Also refresh the installed macOS dashboard at ${appLocation(vault).path}`]
          : [];
      return reviewPlan(title, [...context, ...modeContext(mode), ...managedApp], changes, guides);
    };
    let plan: ChangePlan;
    if (options.operation === "upgrade" && options.tag !== undefined) {
      const data = upgradeChanges(vault, cache, source, local, options.tag);
      mkdirSync(data.snapshot, { recursive: true });
      data.makeLock();
      if (options.apply && data.bun !== Bun.version)
        throw new Error(`The target pins Bun ${data.bun}. See the migration guide before applying.`);
      plan = review(
        `Upgrade ${lock.upstream.tag} → ${options.tag}`,
        [head, ...data.review],
        [...data.changes, lockChange(vault, cache.dir)],
        data.guideText,
      );
    } else {
      const base = checkedBase(cache, source, local, lock, loadManifest(vault).upstream);
      const data = resetChanges(vault, base, options);
      plan = review(`Reset app to ${lock.upstream.tag}`, [head, lock.upstream.commit, ...data.context], data.changes);
    }
    if (!options.apply || plan.changes.length === 0) return { code: 0, out: plan.summary };
    if (plan.sensitive && !options.terminal)
      return {
        code: 2,
        out: "Run this apply with --terminal in your own terminal. --approve accepts ordinary plans only.",
      };
    if (options.terminal) {
      if (!(await (deps.confirm ?? terminalConfirm)(plan)))
        return { code: 2, out: "Terminal confirmation was declined or unavailable. No vault files changed." };
    } else if (options.approve !== `ordinary:${plan.digest}`)
      return { code: 2, out: "The digest does not match the current plan. Review a new plan." };
    const applied = mode as Maintenance;
    await applyPlan(vault, plan, head, cache, deps, options.operation, applied);
    if (managedApp.length && appLocation(vault).managed) {
      try {
        await installMacApp(vault, dashboardBinary(vault), foreground);
      } catch (error) {
        return {
          code: 2,
          out: `Vault ${options.operation} committed. App refresh failed. ${error instanceof Error ? error.message : ""} Retry with lares dashboard --install-app.`,
        };
      }
    }
    const codex = plan.changes.some((change) => change.path === ".codex/hooks.json");
    return {
      code: 0,
      out: [
        `Applied and committed ${options.operation} (${plan.digest.slice(0, 12)}).`,
        ...(applied.native
          ? []
          : [
              applied.ui === "none" || applied.ui === "web"
                ? `dashboard.ui is ${applied.ui}: no desktop build was made${applied.ui === "none" ? " and no UI packages were installed" : ""}.`
                : "The desktop dashboard is not built in this vault, so it was not rebuilt (`lares dashboard --build`).",
            ]),
        ...(codex ? ["In Codex, run /hooks to review and re-trust the updated hooks."] : []),
      ].join("\n"),
    };
  } catch (error) {
    return { code: 2, out: error instanceof Error ? reviewText(error.message) : "The operation failed." };
  } finally {
    cache?.close();
  }
}
