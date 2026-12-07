#!/usr/bin/env bun
/**
 * `lares` CLI entry point. Runs from source with Bun (ADR 0007).
 * Commands are added by later work items (doctor: LARES-005).
 */
import { CORE_VERSION } from "@lares/core";

const USAGE = `Usage: lares <command> [options]

Commands:
  --version   Print the core version
  --help      Show this help

More commands (doctor, today, build, hook) are not implemented yet.`;

export function run(argv: readonly string[]): { code: number; out: string } {
  const [command] = argv;
  switch (command) {
    case "--version":
      return { code: 0, out: CORE_VERSION };
    case undefined:
    case "--help":
      return { code: 0, out: USAGE };
    default:
      return { code: 2, out: `Unknown command: ${command}\n\n${USAGE}` };
  }
}

if (import.meta.main) {
  const { code, out } = run(Bun.argv.slice(2));
  (code === 0 ? console.log : console.error)(out);
  process.exit(code);
}
