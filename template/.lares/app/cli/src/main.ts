#!/usr/bin/env bun
/**
 * `lares` CLI entry point. Runs from source with Bun (ADR 0007).
 * Exit codes: 0 success, 1 data errors found, 2 usage or environment error.
 */
import { CORE_VERSION } from "@lares/core";
import { type CommandResult, type DoctorPart, doctor } from "./doctor.ts";
import { HOOK_EVENTS, hook } from "./hook.ts";

const USAGE = `Usage: lares <command> [options]

Commands:
  doctor [--only contract|safety]    Check the vault contract and safety (exit 1 on errors)
  hook <event>                       Agent hook logic; reads a JSON event on stdin, writes a JSON decision
                                     (events: ${HOOK_EVENTS.join(", ")})
  --version                          Print the core version
  --help                             Show this help

Options:
  --vault <path>   Vault root (default: current directory)
  --json           Machine-readable output
  --only <part>    doctor: run only the contract or the safety checks`;

interface ParsedArgs {
  command: string | undefined;
  vault: string;
  json: boolean;
  only?: DoctorPart;
  /** Positional argument after the command (the hook event). */
  target?: string;
  error?: string;
}

export function parseArgs(argv: readonly string[], cwd: string): ParsedArgs {
  const parsed: ParsedArgs = { command: undefined, vault: cwd, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") parsed.json = true;
    else if (arg === "--vault") {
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
    else if (parsed.command === "hook" && parsed.target === undefined && arg !== undefined) parsed.target = arg;
    else return { ...parsed, error: `Unexpected argument: ${arg}` };
  }
  return parsed;
}

export async function run(
  argv: readonly string[],
  cwd: string = process.cwd(),
  readStdin: () => Promise<string> = () => Bun.stdin.text(),
): Promise<CommandResult> {
  const args = parseArgs(argv, cwd);
  if (args.error !== undefined) return { code: 2, out: `${args.error}\n\n${USAGE}` };
  switch (args.command) {
    case "--version":
      return { code: 0, out: CORE_VERSION };
    case undefined:
    case "--help":
      return { code: 0, out: USAGE };
    case "doctor":
      return doctor({ vault: args.vault, json: args.json, only: args.only });
    case "hook":
      if (args.target === undefined) return { code: 2, out: `hook needs an event\n\n${USAGE}` };
      return hook(args.target, await readStdin(), { vault: args.vault });
    default:
      return { code: 2, out: `Unknown command: ${args.command}\n\n${USAGE}` };
  }
}

if (import.meta.main) {
  const { code, out } = await run(Bun.argv.slice(2));
  (code === 2 ? console.error : console.log)(out);
  process.exit(code);
}
