#!/usr/bin/env bun
/**
 * `lares` CLI entry point. Runs from source with Bun (ADR 0007).
 * Exit codes: 0 success, 1 data errors found, 2 usage or environment error.
 */
import { CORE_VERSION } from "@lares/core";
import { type CommandResult, doctor } from "./doctor.ts";

const USAGE = `Usage: lares <command> [options]

Commands:
  doctor [--vault <path>] [--json]   Validate the vault contract (exit 1 on errors)
  --version                          Print the core version
  --help                             Show this help

Options:
  --vault <path>   Vault root (default: current directory)
  --json           Machine-readable output`;

interface ParsedArgs {
  command: string | undefined;
  vault: string;
  json: boolean;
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
    else if (parsed.command === undefined) parsed.command = arg;
    else return { ...parsed, error: `Unexpected argument: ${arg}` };
  }
  return parsed;
}

export async function run(argv: readonly string[], cwd: string = process.cwd()): Promise<CommandResult> {
  const args = parseArgs(argv, cwd);
  if (args.error !== undefined) return { code: 2, out: `${args.error}\n\n${USAGE}` };
  switch (args.command) {
    case "--version":
      return { code: 0, out: CORE_VERSION };
    case undefined:
    case "--help":
      return { code: 0, out: USAGE };
    case "doctor":
      return doctor({ vault: args.vault, json: args.json });
    default:
      return { code: 2, out: `Unknown command: ${args.command}\n\n${USAGE}` };
  }
}

if (import.meta.main) {
  const { code, out } = await run(Bun.argv.slice(2));
  (code === 2 ? console.error : console.log)(out);
  process.exit(code);
}
