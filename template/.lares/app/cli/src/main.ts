#!/usr/bin/env bun
/**
 * `lares` CLI entry point. Runs from source with Bun (ADR 0007).
 * Exit codes: 0 success, 1 data errors found, 2 usage or environment error.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CORE_VERSION, MANIFEST_PATH, parseYamlMapping } from "@lares/core";
import { agentHook } from "./adapters/index.ts";
import { type CommandResult, type DoctorPart, doctor } from "./doctor.ts";
import { gitPreCommit, installHooks } from "./git-floor.ts";
import { HOOK_EVENTS, hook } from "./hook.ts";
import { parseSetupArgs, setup } from "./setup.ts";
import { buildCommand, todayCommand } from "./today.ts";

const SETUP_USAGE = `Usage: lares setup --source <release checkout> --vault <path> --name <name> --timezone <IANA zone>
                   [--modules a,b] [--agents claude-code,codex] [--bin-dir <dir>] [--date YYYY-MM-DD]
Run from a checkout of a release tag (see setup/SETUP.md). Creates a new vault; never touches an existing one.`;

const USAGE = `Usage: lares <command> [options]

Commands:
  doctor [--only contract|safety] [--staged]
                                     Check the vault contract and safety (exit 1 on errors);
                                     --staged checks the Git index instead of the working tree
  hooks install                      Point Git at the vault's hooks (.lares/hooks)
  today [--date d] [--days n]        Overdue, due and upcoming loops and reminders, recent agent changes
  build [--date d]                   Regenerate derived/ (git-ignored, never committed)
  setup --source … --vault … …       Create a new vault from a release checkout (see setup/SETUP.md)
  hook <event>                       Agent hook logic; reads a JSON event on stdin, writes a JSON decision
                                     (events: ${HOOK_EVENTS.join(", ")}; git-pre-commit for the Git hook)
  --version                          Print the core version
  --help                             Show this help

Options:
  --vault <path>   Vault root (default: current directory)
  --json           Machine-readable output
  --only <part>    doctor: run only the contract or the safety checks
  --agent <name>   hook: read and answer in that agent's native hook format (claude-code, codex)`;

interface ParsedArgs {
  command: string | undefined;
  vault: string;
  json: boolean;
  only?: DoctorPart;
  staged?: boolean;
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
      if (value !== "contract" && value !== "safety") return { ...parsed, error: "--only needs contract or safety" };
      parsed.only = value;
    } else if (parsed.command === undefined) parsed.command = arg;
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

export async function run(
  argv: readonly string[],
  cwd: string = process.cwd(),
  readStdin: () => Promise<string> = () => Bun.stdin.text(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<CommandResult> {
  if (argv[0] === "setup") {
    const options = parseSetupArgs(argv.slice(1));
    return "error" in options ? { code: 2, out: `${options.error}\n\n${SETUP_USAGE}` } : setup(options);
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
    case "today":
      return todayCommand({ vault: args.vault, json: args.json, date: args.date, days: args.days });
    case "build":
      return buildCommand({ vault: args.vault, date: args.date });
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
