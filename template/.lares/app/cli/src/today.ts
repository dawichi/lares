/**
 * `lares today` (LARES-011) and `lares build` (LARES-012). Core computes the report and the derived files
 * from a given date; this edge picks the date (the vault's timezone, or `--date`) and does the I/O.
 */
import { existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  buildSnapshot,
  derive,
  isValidDate,
  readVaultFiles,
  type TodayItem,
  type TodayReport,
  today,
  type VaultSnapshot,
} from "@lares/core";
import { type CommandResult, isVault } from "./doctor.ts";
import { BunVaultReader } from "./fs-reader.ts";
import { describeLeft, type LeftChanges, leftChanges } from "./pending.ts";
import { type Runner, runProcess } from "./process.ts";

export interface DateOptions {
  /** `--date YYYY-MM-DD`; default: today in the vault's timezone. */
  readonly date?: string | undefined;
  /** Injected for deterministic tests. */
  readonly now?: () => Date;
}

/** The calendar date at `now` in `timeZone`; null when the zone is unknown. */
export function dateInZone(now: Date, timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
      now,
    );
  } catch {
    return null;
  }
}

function vaultTimezone(snapshot: VaultSnapshot): string | null {
  const vault = snapshot.manifest?.["vault"];
  const zone = typeof vault === "object" && vault !== null ? (vault as Record<string, unknown>)["timezone"] : undefined;
  return typeof zone === "string" ? zone : null;
}

/** Resolves the report date: `--date`, else the vault timezone, else the system timezone (with a note). */
export function resolveDate(
  snapshot: VaultSnapshot,
  options: DateOptions,
): { date: string; note?: string } | { error: string } {
  if (options.date !== undefined) {
    return isValidDate(options.date)
      ? { date: options.date }
      : { error: `--date must be a calendar date (YYYY-MM-DD): ${options.date}` };
  }
  const now = (options.now ?? (() => new Date()))();
  const zone = vaultTimezone(snapshot);
  const inZone = zone === null ? null : dateInZone(now, zone);
  if (inZone !== null) return { date: inZone };
  const system = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    date: dateInZone(now, system) ?? now.toISOString().slice(0, 10),
    note: `The vault timezone ${zone === null ? "is not set" : `"${zone}" is unknown`}; used the system timezone (${system}).`,
  };
}

async function load(vault: string): Promise<VaultSnapshot> {
  return buildSnapshot(await readVaultFiles(new BunVaultReader(vault)));
}

export interface RecentChange {
  readonly date: string;
  readonly commit: string;
  readonly subject: string;
}

/** Agent commits (`lares: …`) in the 7 days up to the report date. Empty outside a Git repository. */
async function recentChanges(vault: string, date: string, run: Runner): Promise<RecentChange[]> {
  const out = await run(
    [
      "git",
      "log",
      "-n",
      "50",
      "--date=short",
      "--format=%ad%x09%h%x09%s",
      "--grep=^lares:",
      `--until=${date} 23:59:59`,
    ],
    { cwd: vault },
  );
  if (out === null || out.code !== 0) return [];
  const since = new Date(`${date}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - 7);
  const from = since.toISOString().slice(0, 10);
  return out.stdout
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((parts): parts is [string, string, string] => parts.length === 3 && (parts[0] ?? "") >= from)
    .slice(0, 5)
    .map(([d, commit, subject]) => ({ date: d, commit, subject }));
}

function itemLine(item: TodayItem): string {
  const when =
    item.kind === "loop" && item.days <= 0
      ? "review"
      : item.days < 0
        ? `${-item.days} day${item.days === -1 ? "" : "s"} late`
        : item.days === 0
          ? "today"
          : `in ${item.days} day${item.days === 1 ? "" : "s"}`;
  return `  ${item.date}${item.time ? ` ${item.time}` : ""}  ${item.id.padEnd(6)} ${item.title}  [${[item.area, when].filter(Boolean).join(", ")}]  ${item.path}:${item.line}`;
}

function formatToday(
  report: TodayReport,
  changes: readonly RecentChange[],
  left: readonly LeftChanges[],
  note?: string,
): string {
  const section = (title: string, items: readonly TodayItem[]) =>
    items.length === 0 ? [`${title}: none`] : [`${title} (${items.length})`, ...items.map(itemLine)];
  return [
    `Today ${report.date}`,
    ...(note !== undefined ? [note] : []),
    "",
    ...section(
      "Overdue",
      report.overdue.filter((i) => i.kind !== "loop"),
    ),
    ...section(
      "To review",
      report.overdue.filter((i) => i.kind === "loop"),
    ),
    ...section("Due today", report.dueToday),
    ...section(`Next ${report.horizonDays} days`, report.upcoming),
    "",
    ...(changes.length === 0
      ? ["Recent agent changes: none"]
      : ["Recent agent changes", ...changes.map((c) => `  ${c.date}  ${c.commit}  ${c.subject}`)]),
    // ADR 0017: a turn that ended without its commit (the agent or terminal closed) leaves work only the owner sees.
    ...(left.length === 0 ? [] : ["", "Uncommitted agent changes", ...left.map((l) => `  ${describeLeft(l)}.`)]),
    "",
    `Data issues: ${report.dataIssues.errors} errors, ${report.dataIssues.warnings} warnings${report.dataIssues.errors > 0 ? " (run lares doctor)" : ""}.`,
  ].join("\n");
}

export interface TodayOptions extends DateOptions {
  readonly vault: string;
  readonly json: boolean;
  readonly days?: number | undefined;
  readonly run?: Runner;
  /** Milliseconds since the epoch, for left-behind session changes (default: the system clock). */
  readonly clock?: () => number;
}

/** `lares today`: exit 0 (it reports; `doctor` is the check), 2 on usage errors. */
export async function todayCommand(options: TodayOptions): Promise<CommandResult> {
  const vault = resolve(options.vault);
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${vault} (no .lares/ folder).` };
  const snapshot = await load(vault);
  const resolved = resolveDate(snapshot, options);
  if ("error" in resolved) return { code: 2, out: resolved.error };
  const report = today(snapshot, resolved.date, options.days ?? 14);
  const run = options.run ?? runProcess;
  const changes = await recentChanges(vault, resolved.date, run);
  const left = await leftChanges(vault, run, (options.clock ?? Date.now)());
  if (options.json)
    return { code: 0, out: JSON.stringify({ ...report, recentChanges: changes, uncommitted: left }, null, 2) };
  return { code: 0, out: formatToday(report, changes, left, resolved.note) };
}

export interface BuildOptions extends DateOptions {
  readonly vault: string;
  readonly run?: Runner;
}

export const DERIVED_DIR = "derived";

/**
 * `lares build`: regenerates `derived/` (ADR 0011). Refuses unless Git ignores `derived/`, so derived data
 * can never be committed by accident, and refuses a `derived` that is a symlink (it would write elsewhere).
 */
export async function buildCommand(options: BuildOptions): Promise<CommandResult> {
  const vault = resolve(options.vault);
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${vault} (no .lares/ folder).` };
  const target = join(vault, DERIVED_DIR);
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
    return { code: 2, out: `Refusing to build: ${DERIVED_DIR} is a symlink.` };
  }
  const ignored = await (options.run ?? runProcess)(["git", "check-ignore", "-q", `${DERIVED_DIR}/`], { cwd: vault });
  if (ignored === null || ignored.code !== 0) {
    return {
      code: 2,
      out: `Refusing to build: Git does not ignore ${DERIVED_DIR}/ in ${vault}. Add "${DERIVED_DIR}/" to .gitignore (derived data is never committed, ADR 0011).`,
    };
  }
  const snapshot = await load(vault);
  const resolved = resolveDate(snapshot, options);
  if ("error" in resolved) return { code: 2, out: resolved.error };
  const files = derive(snapshot, { date: resolved.date });
  // Regenerated from scratch: stale files from older derivations must not survive.
  rmSync(target, { recursive: true, force: true });
  for (const [path, text] of files) {
    const file = join(target, ...path.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return {
    code: 0,
    out: [
      `Built ${files.size} files in ${DERIVED_DIR}/ for ${resolved.date}.`,
      ...(resolved.note !== undefined ? [resolved.note] : []),
    ].join("\n"),
  };
}
