/**
 * `lares import <mapping> <file> [--write]` (LARES-050, spec/finance-ledger.md "Imports"). Runs a declarative
 * mapping over a bank export in `sources/` and previews the result: new rows, duplicates skipped, rows that
 * failed. With `--write` and no failed row, it appends the new rows to the mapping's target dataset:
 * - only rows the mapping engine produced, only to the mapping's target, which must be a module dataset
 *   marked `lares:import`; the input must be inside `sources/`. There is no other write path;
 * - after the exact checks `lares hook` runs (`writeProblems`, `contractErrors`), not copies;
 * - atomically (temporary file, then rename), with the whole read-to-record step under a per-vault lock;
 * - recording the path and the import for the turn-end commit of the agent session that ran it (`--session`,
 *   `LARES_SESSION`, or the vault's only active session), which gets a `Lares-Import:` trailer.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import {
  buildSnapshot,
  checkMapping,
  formatRows,
  type ImportMapping,
  type ImportResult,
  importedFields,
  moduleOf,
  parseCsv,
  parseMapping,
  readVaultFiles,
  runMapping,
} from "@lares/core";
import type { CommandResult } from "./doctor.ts";
import { BunVaultReader } from "./fs-reader.ts";
import { contractErrors, writeProblems } from "./hook.ts";
import { uncommitted } from "./pending.ts";
import { type Runner, runProcess } from "./process.ts";
import { markBefore, recordWrites, resolveSession } from "./turn-state.ts";
import { type Clock, updateTurnState } from "./turn-update.ts";
import { VaultLockBusy, withVaultLock } from "./vault-lock.ts";

export const IMPORT_USAGE = `Usage: lares import <mapping> <file in sources/> [--write] [--session <id>] [--json] [--vault <path>]
Previews the rows a mapping produces from a bank export: new rows, duplicates skipped, rows that failed.
--write appends the new rows to the mapping's dataset, only when no row failed. With several agent sessions
active in the vault, --session <id> says which session's turn-end commit records the import.
Mappings: areas/<module>/mappings/<name>.mapping.yaml (yours) and .lares/modules/<module>/importers/ (upstream).`;

/** The checks `lares import` runs before writing; the same functions as the pre-write and post-write hooks. */
export const IMPORT_CHECKS = { writeProblems, contractErrors } as const;

export interface ImportArgs {
  readonly vault: string;
  readonly mapping: string;
  readonly file: string;
  readonly write: boolean;
  readonly json: boolean;
  /** The agent session whose turn-end commit includes this import (default: `LARES_SESSION`, then the only active one). */
  readonly session?: string;
  /** Where `LARES_SESSION` is read from (default: the process environment). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: Clock;
  /** Runs Git (default: the real process runner); injectable for tests. */
  readonly run?: Runner;
}

/** File operations for the atomic write; injectable so a test can interrupt it. */
export interface WriteOps {
  readonly writeFileSync: (path: string, text: string) => void;
  readonly renameSync: (from: string, to: string) => void;
  readonly rmSync: (path: string, options: { force: true }) => void;
}

const NODE_OPS: WriteOps = { writeFileSync: (p, t) => writeFileSync(p, t), renameSync, rmSync };

/** Writes `text` to `path` through a temporary file in the same folder, so a crash leaves the old file whole. */
export function writeAtomic(path: string, text: string, ops: WriteOps = NODE_OPS): void {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    ops.writeFileSync(tmp, text);
    ops.renameSync(tmp, path);
  } catch (error) {
    ops.rmSync(tmp, { force: true });
    throw error;
  }
}

/** Every mapping file named `<name>.mapping.yaml`, in a module's importers or an area's mappings. */
function mappingFiles(vault: string, name: string): string[] {
  const found: string[] = [];
  const look = (root: string, sub: string) => {
    const dir = join(vault, root);
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = join(root, entry.name, sub, `${name}.mapping.yaml`);
      if (existsSync(join(vault, file))) found.push(file);
    }
  };
  look(".lares/modules", "importers");
  look("areas", "mappings");
  return found;
}

function fail(code: number, message: string): CommandResult {
  return { code, out: message };
}

function preview(
  mapping: ImportMapping,
  source: string,
  sha256: string,
  result: ImportResult,
  fields: readonly string[],
): string {
  const lines = [
    `Import preview: ${mapping.name} → ${mapping.target}`,
    `  source: ${source} (sha256 ${sha256})`,
    `  ${result.rows.length} new rows, ${result.duplicates.length} duplicates skipped, ${result.errors.length} rows failed`,
  ];
  if (result.rows.length > 0) {
    lines.push("  new:");
    for (const row of result.rows) {
      lines.push(`    line ${row.line}: ${fields.map((f) => row.values[f] ?? "").join("  ")}`);
    }
  }
  if (result.duplicates.length > 0)
    lines.push(`  duplicates (already imported): lines ${result.duplicates.join(", ")}`);
  if (result.errors.length > 0) {
    lines.push("  failed:");
    for (const e of result.errors) lines.push(`    line ${e.line}: ${e.message}`);
  }
  return lines.join("\n");
}

export async function importCommand(args: ImportArgs, ops: WriteOps = NODE_OPS): Promise<CommandResult> {
  let vault: string;
  try {
    vault = realpathSync(args.vault);
  } catch {
    return fail(2, `${args.vault}: not found`);
  }
  if (!args.write) return runImport(vault, args, ops);
  // Read, dedupe, check and replace under one per-vault lock, so concurrent imports can't drop each other's
  // rows: everything is read after the lock is held.
  try {
    return await withVaultLock(vault, "import", () => runImport(vault, args, ops));
  } catch (error) {
    if (error instanceof VaultLockBusy) return fail(1, error.message);
    throw error;
  }
}

async function runImport(vault: string, args: ImportArgs, ops: WriteOps): Promise<CommandResult> {
  // The mapping: exactly one file with that name.
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(args.mapping)) return fail(2, `${args.mapping}: not a mapping name`);
  const files = mappingFiles(vault, args.mapping);
  if (files.length === 0) return fail(2, `No mapping named ${args.mapping} (${IMPORT_USAGE.split("\n").at(-1)})`);
  if (files.length > 1) return fail(2, `Two mappings are named ${args.mapping}: ${files.join(", ")}. Rename one.`);
  const mappingPath = files[0] as string;
  const { mapping, problems } = parseMapping(readFileSync(join(vault, mappingPath), "utf8"));
  if (mapping === null) return fail(2, `${mappingPath} is invalid:\n  ${problems.join("\n  ")}`);
  if (mapping.name !== args.mapping) return fail(2, `${mappingPath}: name is "${mapping.name}", not "${args.mapping}"`);

  // The target: a module dataset marked as an import target.
  const snapshot = buildSnapshot(await readVaultFiles(new BunVaultReader(vault)));
  const target = snapshot.datasets.get(mapping.target);
  if (target === undefined)
    return fail(2, `${mappingPath}: the target ${mapping.target} is not a dataset of this vault`);
  if (!mapping.target.includes(".") || !snapshot.modules.has(moduleOf(mapping.target))) {
    return fail(2, `${mappingPath}: the target ${mapping.target} is not an installed module's dataset`);
  }
  if (target.resource.importTarget === null) {
    return fail(2, `${mappingPath}: ${mapping.target} is not marked as an import target (lares:import)`);
  }
  if (target.rows === null) return fail(1, `${target.path} can't be read: run lares doctor`);
  const mismatch = checkMapping(mapping, target.resource);
  if (mismatch.length > 0) return fail(2, `${mappingPath} doesn't fit ${mapping.target}:\n  ${mismatch.join("\n  ")}`);
  // The file may lack an optional column (dataset.missing-column). One the import fills must be there: its values
  // would be dropped, and without the dedupe key a second import would repeat every row.
  const csvPath = join(vault, target.path);
  const current = readFileSync(csvPath, "utf8");
  const parsed = parseCsv(current);
  const header = parsed.ok ? parsed.records[0]?.fields.map((name) => name.trim()) : undefined;
  if (header === undefined) return fail(1, `${target.path} has no header: run lares doctor`);
  const absent = importedFields(mapping, target.resource).filter((field) => !header.includes(field));
  if (absent.length > 0) {
    return fail(
      1,
      `${target.path} has no column for ${absent.join(", ")}, which this import fills: add it to the header and an empty value to every row, then run again`,
    );
  }

  // The input: a file inside sources/, after resolving links.
  let input: string;
  try {
    input = realpathSync(resolve(process.cwd(), args.file));
  } catch {
    try {
      input = realpathSync(resolve(vault, args.file));
    } catch {
      return fail(2, `${args.file}: not found`);
    }
  }
  const rel = relative(vault, input).split(sep).join("/");
  if (!rel.startsWith("sources/") || rel.split("/").includes("..")) {
    return fail(2, `${args.file}: the input must be a file inside the vault's sources/ folder`);
  }
  const bytes = readFileSync(input);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let text: string;
  try {
    text = new TextDecoder(mapping.input.encoding, { fatal: true }).decode(bytes);
  } catch {
    return fail(1, `${rel}: not valid ${mapping.input.encoding} text`);
  }

  const it = target.resource.importTarget;
  const existingKeys = new Set<string>([
    ...target.rows.map((r) => r.values.get(it.key)?.key).filter((k): k is string => k !== undefined),
    ...target.invalidRows.map((r) => r.values[it.key] ?? "").filter((k) => k !== ""),
  ]);
  const result = runMapping({
    mapping,
    target: target.resource,
    text,
    sourcePath: rel,
    existingKeys,
    hash: (s) => createHash("sha256").update(s).digest("hex"),
  });
  const shown = ["date", "amount", "description"].filter((f) => mapping.columns[f] !== undefined);
  const report = preview(mapping, rel, sha256, result, shown.length > 0 ? shown : Object.keys(mapping.columns));
  const json = (written: boolean, extra: Record<string, unknown> = {}) =>
    JSON.stringify(
      { mapping: mapping.name, target: mapping.target, source: rel, sha256, ...result, written, ...extra },
      null,
      2,
    );

  if (result.errors.length > 0) {
    return {
      code: 1,
      out: args.json ? json(false) : `${report}\n\nNothing was written: fix the mapping or the file first.`,
    };
  }
  if (!args.write || result.rows.length === 0) {
    const hint = result.rows.length === 0 ? "Nothing new to import." : "Run again with --write to append the new rows.";
    return { code: 0, out: args.json ? json(false) : `${report}\n\n${hint}` };
  }

  // Write: the current file plus the new rows, checked like any agent write, then swapped in atomically.
  const now = args.now ?? Date.now;
  // The session is settled before anything is written: with several active sessions nothing is written, because
  // the rows would be committed by whichever session ends its turn first.
  const chosen = resolveSession(vault, args.session, args.env ?? process.env, now());
  if ("error" in chosen) return fail(2, `${report}\n\nNothing was written: ${chosen.error}`);
  const next = `${current === "" || current.endsWith("\n") ? current : `${current}\n`}${formatRows(header, result.rows)}`;
  const denied = IMPORT_CHECKS.writeProblems(vault, [{ path: target.path, content: next }]);
  if (denied.length > 0) return fail(1, `${report}\n\nNot written, the write was refused:\n${denied.join("\n")}`);
  const issues = await IMPORT_CHECKS.contractErrors(vault, [target.path], new Map([[target.path, next]]));
  if (issues.length > 0) {
    const listed = issues.map((i) => `- ${i.path}${i.line !== undefined ? `:${i.line}` : ""} ${i.code}: ${i.message}`);
    return fail(1, `${report}\n\nNot written, the result would break the contract:\n${listed.join("\n")}`);
  }
  // Uncommitted changes already in the file are the owner's: the turn-end commit must not take them as the import.
  const dirty = await uncommitted(vault, args.run ?? runProcess, [target.path]);
  // The file is written only once the session's lock is held, and recorded under the same lock: a lock left behind
  // by a stopped command stops the import before anything is written, never after.
  let wrote = false;
  try {
    await updateTurnState(
      vault,
      chosen.session,
      (state) => {
        const marked = markBefore(state, [target.path], dirty);
        writeAtomic(csvPath, next, ops);
        wrote = true;
        return {
          ...recordWrites(vault, marked, [target.path]),
          imports: [...(state.imports ?? []), { mapping: mapping.name, sha256 }],
        };
      },
      now,
    );
  } catch (error) {
    if (!wrote) {
      if (error instanceof VaultLockBusy) return fail(1, `${report}\n\n${error.message}`);
      throw error;
    }
    // Written, but the record failed: say exactly that, so a retry ("nothing new") is not mistaken for success.
    return fail(
      1,
      `${report}\n\nAppended ${result.rows.length} rows to ${target.path}, but the import could not be recorded for the end-of-turn commit (${(error as Error).message}). Do not run the import again: the rows are there. Commit ${target.path} yourself, with the trailer "Lares-Import: ${mapping.name} ${sha256}".`,
    );
  }
  return {
    code: 0,
    out: args.json
      ? json(true, { path: target.path })
      : `${report}\n\nAppended ${result.rows.length} rows to ${target.path}. The turn-end commit records the import (Lares-Import: ${mapping.name} ${sha256}); outside an agent session, commit it yourself.`,
  };
}

/** `lares import <mapping> <file> [--write] [--session id] [--json] [--vault v]`. */
export function parseImportArgs(argv: readonly string[], cwd: string): ImportArgs | { error: string } {
  let vault = cwd;
  let session: string | undefined;
  let write = false;
  let json = false;
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--write") write = true;
    else if (arg === "--json") json = true;
    else if (arg === "--vault") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) return { error: "--vault needs a value" };
      vault = v;
    } else if (arg === "--session") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--") || v.trim() === "") return { error: "--session needs an id" };
      session = v;
    } else if (arg.startsWith("--session=") && arg.length > "--session=".length) {
      session = arg.slice("--session=".length);
    } else if (arg.startsWith("--")) return { error: `Unknown option: ${arg}` };
    else positional.push(arg);
  }
  const [mapping, file, ...rest] = positional;
  if (mapping === undefined || file === undefined) return { error: "import needs a mapping and a file" };
  if (rest.length > 0) return { error: `Unexpected argument: ${rest[0]}` };
  return { vault, mapping, file, write, json, ...(session !== undefined ? { session } : {}) };
}
