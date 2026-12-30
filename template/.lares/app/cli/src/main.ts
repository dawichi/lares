#!/usr/bin/env bun
/**
 * `lares` CLI entry point. Runs from source with Bun (ADR 0007).
 * Exit codes: 0 success, 1 data errors found, 2 usage or environment error.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CORE_VERSION, MANIFEST_PATH, parseYamlMapping } from "@lares/core";
import { agentHook } from "./adapters/index.ts";
import { archiveCommand } from "./archive.ts";
import { BACKUP_USAGE, type BackupArgs, backup } from "./backup.ts";
import { defaultBackupDeps } from "./backup-platform.ts";
import { contextCommand } from "./context.ts";
import { dashboard, foreground } from "./dashboard.ts";
import { type CommandResult, type DoctorPart, doctor } from "./doctor.ts";
import { EVOLUTION_USAGE, evolve, parseEvolution } from "./evolution.ts";
import { exportCommand } from "./export.ts";
import { FILE_USAGE, fileCommand, parseFileArgs } from "./file.ts";
import { gitPreCommit, installHooks } from "./git-floor.ts";
import { HOOK_EVENTS, hook } from "./hook.ts";
import { IMPORT_USAGE, importCommand, parseImportArgs } from "./import.ts";
import { PROPOSE_USAGE, parseProposal, propose } from "./propose.ts";
import { RECORD_USAGE, recordCommand } from "./record.ts";
import { scanCommand } from "./scan.ts";
import { serve } from "./serve/command.ts";
import { parseSetupArgs, setup } from "./setup.ts";
import { buildCommand, todayCommand } from "./today.ts";
import { uiCommand } from "./ui.ts";
import { parseUninstall, UNINSTALL_USAGE, uninstall } from "./uninstall.ts";
import { workspaceCommand } from "./workspaces.ts";

const SETUP_USAGE = `Usage: lares setup --source <release checkout> --commit <reviewed commit SHA> [--tag vX.Y.Z]
                   --vault <path> --name <name> [--app-name <label>] [--ui none|web|desktop]
                   --timezone <IANA zone>
                   [--use personal|freelance|work|mix] [--language <tag>] [--backup offsite|local|external|none]
                   [--modules a,b] [--agents claude-code,codex] [--bin-dir <dir>] [--date YYYY-MM-DD]
                   [--plan | --list-files | --approve setup:<digest>]
Run from a checkout of a release tag (see setup/SETUP.md). Creates a new vault; never touches an existing one.
Preview with --plan or inspect every file with --list-files. Both leave the vault untouched.
With local, external or offsite backup selected, an agent can pass the full plan digest after the owner agrees in chat.
Without --approve, setup asks for confirmation in the owner's terminal.`;

const USAGE = `Usage: lares <command> [options]

Commands:
  doctor [--only contract|safety|backup] [--staged]
                                     Check the vault contract, safety and backup freshness (exit 1 on
                                     errors); --staged checks the Git index (contract and safety only)
  scan <paths...>                   Check selected local files before import
  archive plan|apply                 Review and move confirmed closures at least 90 days old
  export --path <path> --to <dir>    Preview a local copy for review before sharing
  record [--session <id>] <paths...> Register shell edits for this turn's commit
  file <sources/_drop/…> <sources/<area>/…>
                                     File one new document from the drop folder, never replacing anything
                                     (lares file --help)
  ui draft|plan|apply                Prepare, review or apply local dashboard changes (ui --help)
  workspace list|add|remove          Manage local workspace and output folders
  hooks install                      Point Git at the vault's hooks (.lares/hooks)
  context "topic or ID"              Find notes and records with source references
  today [--date d] [--days n]        Overdue, due and upcoming loops and reminders, recent agent changes
  build [--date d]                   Regenerate derived/ (git-ignored, never committed)
  dashboard [--build] [--install-app] [--self-test]  Open the dashboard. --install-app installs a macOS app in ~/Applications
  serve [--build]                    Web mode (fallback): the dashboard on 127.0.0.1 with a per-run token
  import <mapping> <file> [--write]  Preview, then append, the rows a bank-export mapping produces
                                     (lares import --help)
  backup init|run|check|status|schedule|none|external
                                     Restic, owner-managed backups or a confirmed "no backup" (lares backup --help)
  setup --source … --vault … …       Create a new vault from a release checkout (see setup/SETUP.md)
  upgrade plan|apply                 Merge a newer, reviewed release tag into the vault (lares upgrade --help)
  propose plan|write                 Review and save a local structural proposal (lares propose --help)
  reset-app plan|apply               Restore app files from the locked release (lares reset-app --help)
  uninstall --plan                   Inventory a selected vault without changes (lares uninstall --help)
  hook <event>                       Agent hook logic; reads a JSON event on stdin, writes a JSON decision
                                     (events: ${HOOK_EVENTS.join(", ")}; git-pre-commit for the Git hook)
  --version                          Print the core version
  --help                             Show this help

Options:
  --vault <path>   Vault root (default: current directory)
  --json           Machine-readable output
  --only <part>    doctor: run only the contract, safety or backup checks
  --agent <name>   hook: read and answer in that agent's native hook format (claude-code, codex)`;

interface ParsedArgs {
  command: string | undefined;
  vault: string;
  json: boolean;
  only?: DoctorPart;
  staged?: boolean;
  build?: boolean;
  selfTest?: boolean;
  installApp?: boolean;
  date?: string;
  days?: number;
  /** `hook --agent <name>`: translate that agent's native payload and output. */
  agent?: string;
  /** Positional argument after the command (the hook event). */
  target?: string;
  error?: string;
}

export function parseArgs(argv: readonly string[], cwd: string): ParsedArgs {
  const parsed: ParsedArgs = { command: undefined, vault: cwd, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") parsed.json = true;
    else if (arg === "--staged") parsed.staged = true;
    else if (arg === "--build") parsed.build = true;
    else if (arg === "--install-app" && parsed.command === "dashboard") parsed.installApp = true;
    else if (arg === "--self-test") parsed.selfTest = true;
    else if (arg === "--date") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) return { ...parsed, error: "--date needs YYYY-MM-DD" };
      parsed.date = value;
    } else if (arg === "--days") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 0 || value > 366)
        return { ...parsed, error: "--days needs a whole number from 0 to 366" };
      parsed.days = value;
    } else if (arg === "--agent") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) return { ...parsed, error: "--agent needs a name" };
      parsed.agent = value;
    } else if (arg === "--vault") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return { ...parsed, error: "--vault needs a path" };
      parsed.vault = value;
      i++;
    } else if (arg?.startsWith("--vault=")) parsed.vault = arg.slice("--vault=".length);
    else if (arg === "--only" || arg?.startsWith("--only=")) {
      const value = arg === "--only" ? argv[++i] : arg.slice("--only=".length);
      if (value !== "contract" && value !== "safety" && value !== "backup")
        return { ...parsed, error: "--only needs contract, safety or backup" };
      parsed.only = value;
    } else if (parsed.command === undefined) parsed.command = arg;
    else if (parsed.command === "context" && arg && !arg.startsWith("--"))
      parsed.target = [parsed.target, arg].filter(Boolean).join(" ");
    else if (
      (parsed.command === "hook" || parsed.command === "hooks") &&
      parsed.target === undefined &&
      arg !== undefined
    )
      parsed.target = arg;
    else return { ...parsed, error: `Unexpected argument: ${arg}` };
  }
  return parsed;
}

/**
 * Started through the vault's shim (`.lares/bin/lares` sets LARES_SHIM and LARES_VAULT), the CLI refuses to
 * run under a Bun version other than the one `manifest.yaml` pins, with an install hint (fail loudly).
 */
export function shimBunCheck(
  vault: string,
  env: Readonly<Record<string, string | undefined>>,
  running: string,
): string | null {
  if (env["LARES_SHIM"] !== "1") return null;
  let pinned: unknown;
  try {
    const parsed = parseYamlMapping(readFileSync(join(vault, MANIFEST_PATH), "utf8"));
    pinned = parsed.ok ? parsed.value["bun"] : undefined;
  } catch {
    return null; // not a vault, or no manifest: the command itself reports that
  }
  if (typeof pinned !== "string" || pinned === running) return null;
  return `lares: this vault pins Bun ${pinned}, but Bun ${running} is running. Install Bun ${pinned} (https://bun.sh/docs/installation) and retry.`;
}

/** `lares backup <sub> [target] [--repository r] [--notify] [--at HH:MM] [--json] [--vault v]`. */
export function parseBackupArgs(
  argv: readonly string[],
  cwd: string,
): (BackupArgs & { vault: string }) | { error: string } {
  const parsed: { -readonly [K in keyof BackupArgs]: BackupArgs[K] } & { vault: string } = {
    sub: undefined,
    vault: cwd,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    const value = () => {
      const v = argv[++i];
      return v === undefined || v.startsWith("--") ? null : v;
    };
    if (arg === "--help") return { ...parsed, sub: "--help" };
    if (arg === "--notify") parsed.notify = true;
    else if (arg === "--json") parsed.json = true;
    else if (arg === "--description" || arg === "--repository" || arg === "--at" || arg === "--vault") {
      const v = value();
      if (v === null) return { error: `${arg} needs a value` };
      if (arg === "--description") parsed.description = v;
      else if (arg === "--repository") parsed.repository = v;
      else if (arg === "--at") parsed.at = v;
      else parsed.vault = v;
    } else if (arg === "--password" || arg.startsWith("--password=")) {
      return { error: "Never pass a password as an argument: it is asked on the terminal, or read from stdin." };
    } else if (arg.startsWith("--")) return { error: `Unknown option: ${arg}` };
    else if (parsed.sub === undefined) parsed.sub = arg;
    else if (parsed.target === undefined) parsed.target = arg;
    else return { error: `Unexpected argument: ${arg}` };
  }
  return parsed;
}

/** The vault containing `dir` (the nearest folder with `.lares/manifest.yaml`), or null. */
export function vaultAbove(dir: string): string | null {
  let current = resolve(dir);
  for (;;) {
    if (existsSync(join(current, MANIFEST_PATH))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/**
 * A vault's shim acts on its own vault (LARES_VAULT), which hooks and scheduled backups rely on. Run by hand from
 * inside another vault without --vault, that would act on the wrong vault, so it is refused.
 */
export function wrongVault(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  const own = env["LARES_VAULT"];
  if (own === undefined || argv[0] === "setup" || argv.some((a) => a === "--vault" || a.startsWith("--vault=")))
    return null;
  const here = vaultAbove(cwd);
  if (here === null || real(here) === real(own)) return null;
  return `lares: this is the lares command of ${own}, but the current folder is in the vault ${here}. Run ${join(here, ".lares", "bin", "lares")} (or \`lares\` from PATH), or pass --vault.`;
}

export async function run(
  argv: readonly string[],
  cwd: string = process.cwd(),
  readStdin: () => Promise<string> = () => Bun.stdin.text(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<CommandResult> {
  if (argv[0] === "uninstall") {
    if (argv.length === 2 && argv[1] === "--help") return { code: 0, out: UNINSTALL_USAGE };
    const options = parseUninstall(argv.slice(1));
    return "error" in options
      ? { code: 2, out: `${options.error}\n\n${UNINSTALL_USAGE}` }
      : uninstall(options, env["HOME"]);
  }
  const elsewhere = wrongVault(argv, cwd, env);
  if (elsewhere !== null) return { code: 2, out: elsewhere };
  if (argv[0] === "setup") {
    const options = parseSetupArgs(argv.slice(1));
    return "error" in options ? { code: 2, out: `${options.error}\n\n${SETUP_USAGE}` } : setup(options);
  }
  if (argv[0] === "upgrade" || argv[0] === "reset-app") {
    if (argv[1] === "--help") return { code: 0, out: EVOLUTION_USAGE };
    try {
      const options = parseEvolution(argv[0], argv.slice(1), env["LARES_VAULT"] ?? cwd);
      const problem = shimBunCheck(options.vault, env, Bun.version);
      return problem === null ? evolve(options) : { code: 2, out: problem };
    } catch (error) {
      return { code: 2, out: error instanceof Error ? error.message : EVOLUTION_USAGE };
    }
  }
  if (argv[0] === "propose") {
    if (argv[1] === "--help") return { code: 0, out: PROPOSE_USAGE };
    try {
      const options = parseProposal(argv.slice(1), env["LARES_VAULT"] ?? cwd);
      const problem = shimBunCheck(options.vault, env, Bun.version);
      return problem === null ? propose(options) : { code: 2, out: problem };
    } catch (error) {
      return { code: 2, out: error instanceof Error ? error.message : PROPOSE_USAGE };
    }
  }
  if (argv[0] === "backup") {
    const options = parseBackupArgs(argv.slice(1), env["LARES_VAULT"] ?? cwd);
    if ("error" in options) return { code: 2, out: `${options.error}\n\n${BACKUP_USAGE}` };
    if (options.sub === undefined || options.sub === "--help")
      return { code: options.sub === undefined ? 2 : 0, out: BACKUP_USAGE };
    const problem = shimBunCheck(options.vault, env, Bun.version);
    if (problem !== null) return { code: 2, out: problem };
    return backup(options.vault, options, defaultBackupDeps(env), cwd);
  }
  if (["workspace", "record", "scan", "export", "ui", "archive"].includes(argv[0] ?? "")) {
    const args = argv.slice(1);
    let vault = env["LARES_VAULT"] ?? cwd;
    const index = args.indexOf("--vault");
    if (index >= 0 && (!args.includes("--") || index < args.indexOf("--"))) {
      const path = args[index + 1];
      if (!path || path.startsWith("--")) return { code: 2, out: "--vault needs a path" };
      vault = resolve(cwd, path);
      args.splice(index, 2);
    }
    const problem = shimBunCheck(vault, env, Bun.version);
    if (problem !== null) return { code: 2, out: problem };
    if (argv[0] === "scan") return scanCommand(args, vault, cwd);
    if (argv[0] === "export") return exportCommand(args, vault, cwd);
    if (argv[0] === "record")
      return args[0] === "--help" ? { code: 0, out: RECORD_USAGE } : recordCommand(args, vault, { cwd, env });
    if (!existsSync(join(vault, MANIFEST_PATH))) return { code: 2, out: "Run from a Lares vault." };
    if (argv[0] === "archive") return archiveCommand(args, vault);
    if (argv[0] === "ui") return uiCommand(args, vault);
    return workspaceCommand(args, vault);
  }
  if (argv[0] === "file") {
    if (argv[1] === "--help") return { code: 0, out: FILE_USAGE };
    const options = parseFileArgs(argv.slice(1), env["LARES_VAULT"] ?? cwd);
    if ("error" in options) return { code: 2, out: `${options.error}\n\n${FILE_USAGE}` };
    const problem = shimBunCheck(options.vault, env, Bun.version);
    if (problem !== null) return { code: 2, out: problem };
    return fileCommand({ ...options, env });
  }
  if (argv[0] === "import") {
    if (argv[1] === "--help") return { code: 0, out: IMPORT_USAGE };
    const options = parseImportArgs(argv.slice(1), env["LARES_VAULT"] ?? cwd);
    if ("error" in options) return { code: 2, out: `${options.error}\n\n${IMPORT_USAGE}` };
    const problem = shimBunCheck(options.vault, env, Bun.version);
    if (problem !== null) return { code: 2, out: problem };
    return importCommand(options);
  }
  // The shim knows its vault; an explicit --vault still wins.
  const args = parseArgs(argv, env["LARES_VAULT"] ?? cwd);
  if (args.error !== undefined) return { code: 2, out: `${args.error}\n\n${USAGE}` };
  if (args.command !== "--help" && args.command !== undefined) {
    const problem = shimBunCheck(args.vault, env, Bun.version);
    if (problem !== null) return { code: 2, out: problem };
  }
  switch (args.command) {
    case "--version":
      return { code: 0, out: CORE_VERSION };
    case undefined:
    case "--help":
      return { code: 0, out: USAGE };
    case "doctor":
      return doctor({ vault: args.vault, json: args.json, only: args.only, staged: args.staged });
    case "context":
      return contextCommand(args.vault, args.target, args.json);
    case "today":
      return todayCommand({ vault: args.vault, json: args.json, date: args.date, days: args.days });
    case "build":
      return buildCommand({ vault: args.vault, date: args.date });
    case "dashboard":
      return dashboard({
        vault: args.vault,
        build: args.build === true,
        selfTest: args.selfTest === true,
        installApp: args.installApp === true,
      });
    case "serve":
      return serve({ vault: args.vault, build: args.build === true }, foreground);
    case "hooks":
      if (args.target !== "install") return { code: 2, out: `Usage: lares hooks install [--vault <path>]` };
      return installHooks(args.vault);
    case "hook":
      if (args.target === undefined) return { code: 2, out: `hook needs an event\n\n${USAGE}` };
      if (args.target === "git-pre-commit") return gitPreCommit({ vault: args.vault });
      if (args.agent !== undefined) return agentHook(args.agent, args.target, await readStdin(), args.vault);
      return hook(args.target, await readStdin(), { vault: args.vault });
    default:
      return { code: 2, out: `Unknown command: ${args.command}\n\n${USAGE}` };
  }
}

if (import.meta.main) {
  const { code, out } = await run(Bun.argv.slice(2));
  if (out !== "") (code === 2 ? console.error : console.log)(out);
  process.exit(code);
}
