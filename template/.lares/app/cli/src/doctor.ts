/**
 * `lares doctor`: validates the vault contract (LARES-005) and the vault's safety (LARES-010).
 * Exit codes: 0 clean or warnings only, 1 errors found, 2 usage or not a vault.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type BackupFinding,
  backupFindings,
  buildSnapshot,
  type DataIssue,
  issue,
  MANIFEST_PATH,
  parseBackupConfig,
  parseYamlMapping,
  readVaultFiles,
  type SafetyFinding,
  type VaultPath,
} from "@lares/core";
import { eligibleRows } from "./archive.ts";
import { readStatus } from "./backup.ts";
import { BunVaultReader } from "./fs-reader.ts";
import { GitIndexReader } from "./git-index-reader.ts";
import { reservedNameIssues } from "./lock.ts";
import { type Runner, runProcess } from "./process.ts";
import { checkSafety, defaultSafetyContext, type SafetyContext } from "./safety.ts";
import { resolveDate } from "./today.ts";

export interface CommandResult {
  readonly code: number;
  readonly out: string;
}

export type DoctorPart = "contract" | "safety" | "backup";

export interface DoctorOptions {
  readonly vault: string;
  readonly json: boolean;
  /** Run only one part (default: both). */
  readonly only?: DoctorPart | undefined;
  /**
   * Check the contract on the Git index (what will be committed) instead of the working tree. Backup
   * freshness is skipped: an old backup never blocks a commit.
   */
  readonly staged?: boolean | undefined;
  /** Injected for deterministic tests: the elapsed-time clock, and the wall clock for backup freshness. */
  readonly now?: () => number;
  readonly wallClock?: () => number;
  readonly run?: Runner;
  readonly safetyContext?: (vault: string, manifestBun: string | null) => SafetyContext;
}

export function isVault(dir: string): boolean {
  return existsSync(dir) && statSync(dir).isDirectory() && existsSync(join(dir, ".lares"));
}

function readManifest(root: string): Record<string, unknown> | null {
  try {
    const parsed = parseYamlMapping(readFileSync(join(root, MANIFEST_PATH), "utf8"));
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

function manifestBun(manifest: Readonly<Record<string, unknown>> | null): string | null {
  const bun = manifest?.["bun"];
  return typeof bun === "string" ? bun : null;
}

function formatHuman(
  issues: readonly DataIssue[],
  safety: readonly SafetyFinding[],
  backup: readonly BackupFinding[],
  fileCount: number | null,
  elapsedMs: number,
): string {
  const all = [...safety, ...backup, ...issues];
  const errors = all.filter((i) => i.severity === "error").length;
  const warnings = all.filter((i) => i.severity === "warning").length;
  const lines: string[] = [];
  const label = (severity: "error" | "warning" | "info") => severity.padEnd(7);
  if (safety.length > 0) {
    lines.push("", "Safety");
    for (const f of safety) {
      lines.push(`         ${label(f.severity)}  ${f.code}  ${f.path !== undefined ? `${f.path}: ` : ""}${f.message}`);
    }
  }
  if (backup.length > 0) {
    lines.push("", "Backup");
    for (const f of backup) lines.push(`         ${label(f.severity)}  ${f.code}  ${f.message}`);
  }
  let current = "";
  for (const issue of issues) {
    if (issue.path !== current) {
      current = issue.path;
      lines.push("", current);
    }
    const where = issue.line !== undefined ? `${issue.line}`.padStart(5) : "     ";
    lines.push(`  ${where}  ${label(issue.severity)}  ${issue.code}  ${issue.message}`);
  }
  const checked = fileCount === null ? "vault checked" : `${fileCount} files checked`;
  const summary =
    all.length === 0
      ? `✓ No issues${fileCount === null ? "" : ` in ${fileCount} files`} (${elapsedMs} ms).`
      : `${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}; ${checked} (${elapsedMs} ms).`;
  return [...lines, "", summary].join("\n").replace(/^\n/, "");
}

export async function doctor(options: DoctorOptions): Promise<CommandResult> {
  const now = options.now ?? (() => performance.now());
  const root = resolve(options.vault);
  if (!isVault(root)) {
    return { code: 2, out: `Not a Lares vault: ${root} (no .lares/ folder). Use --vault <path>.` };
  }
  const started = now();
  let issues: readonly DataIssue[] = [];
  let fileCount: number | null = null;
  let manifest: Readonly<Record<string, unknown>> | null;
  const contract = options.only === undefined || options.only === "contract";
  if (contract) {
    let files: Map<VaultPath, string>;
    try {
      files = await readVaultFiles(
        options.staged === true ? new GitIndexReader(root, options.run ?? runProcess) : new BunVaultReader(root),
      );
    } catch (error) {
      // Only listing fails here: a file that can't be read is a `file.unreadable` issue in the report.
      const reason = error instanceof Error ? error.message : String(error);
      return {
        code: 2,
        out:
          options.staged === true ? `Can't read the Git index: ${reason}` : `Can't list the vault's files: ${reason}`,
      };
    }
    const snapshot = buildSnapshot(files);
    issues = [...snapshot.issues, ...(reservedNameIssues(root, files.keys()) ?? [])];
    if (!options.staged && !issues.some((i) => i.severity === "error")) {
      const day = resolveDate(snapshot, { now: () => new Date((options.wallClock ?? Date.now)()) });
      if ("date" in day && !day.note) {
        for (const registry of snapshot.registries) {
          const count = eligibleRows(registry, day.date).length;
          if (count)
            issues = [
              ...issues,
              issue(
                "registry.archive-ready",
                registry.path,
                `Closed for at least 90 days: ${count}. Preview with lares archive plan.`,
                {},
                "warning",
              ),
            ];
        }
      }
    }
    fileCount = files.size;
    manifest = snapshot.manifest;
  } else {
    manifest = readManifest(root);
  }
  let safety: SafetyFinding[] = [];
  if (options.only === undefined || options.only === "safety") {
    const context = options.safetyContext ?? ((v, b) => defaultSafetyContext(v, b, options.run ?? runProcess));
    const ctx = context(root, manifestBun(manifest));
    safety = await checkSafety(options.staged === true ? { ...ctx, staged: true } : ctx);
  }
  let backup: BackupFinding[] = [];
  if ((options.only === undefined && options.staged !== true) || options.only === "backup") {
    // The working tree's manifest: the backup configuration is a property of this machine's vault.
    const current = options.staged === true || !contract ? readManifest(root) : manifest;
    backup = backupFindings(parseBackupConfig(current), readStatus(root), (options.wallClock ?? Date.now)());
  }
  const elapsedMs = Math.round(now() - started);
  const all = [...safety, ...backup, ...issues];
  const errors = all.filter((i) => i.severity === "error").length;
  const code = errors > 0 ? 1 : 0;
  if (options.json) {
    const out = JSON.stringify(
      {
        vault: root,
        ...(options.staged === true ? { staged: true } : {}),
        ok: code === 0,
        summary: { files: fileCount, errors, warnings: all.filter((i) => i.severity === "warning").length, elapsedMs },
        safety,
        backup,
        issues,
      },
      null,
      2,
    );
    return { code, out };
  }
  return { code, out: formatHuman(issues, safety, backup, fileCount, elapsedMs) };
}
