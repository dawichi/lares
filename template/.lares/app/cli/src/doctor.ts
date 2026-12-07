/**
 * `lares doctor`: validates the vault contract (LARES-005) and the vault's safety (LARES-010).
 * Exit codes: 0 clean or warnings only, 1 errors found, 2 usage or not a vault.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildSnapshot,
  type DataIssue,
  MANIFEST_PATH,
  parseYamlMapping,
  readVaultFiles,
  type SafetyFinding,
  type VaultPath,
} from "@lares/core";
import { BunVaultReader } from "./fs-reader.ts";
import { GitIndexReader } from "./git-index-reader.ts";
import { type Runner, runProcess } from "./process.ts";
import { checkSafety, defaultSafetyContext, type SafetyContext } from "./safety.ts";

export interface CommandResult {
  readonly code: number;
  readonly out: string;
}

export type DoctorPart = "contract" | "safety";

export interface DoctorOptions {
  readonly vault: string;
  readonly json: boolean;
  /** Run only one part (default: both). */
  readonly only?: DoctorPart | undefined;
  /** Check the contract on the Git index (what will be committed) instead of the working tree. */
  readonly staged?: boolean | undefined;
  /** Injected for deterministic tests. */
  readonly now?: () => number;
  readonly run?: Runner;
  readonly safetyContext?: (vault: string, manifestBun: string | null) => SafetyContext;
}

export function isVault(dir: string): boolean {
  return existsSync(dir) && statSync(dir).isDirectory() && existsSync(join(dir, ".lares"));
}

function manifestBun(manifest: Readonly<Record<string, unknown>> | null): string | null {
  const bun = manifest?.["bun"];
  return typeof bun === "string" ? bun : null;
}

function readManifestBun(root: string): string | null {
  try {
    const parsed = parseYamlMapping(readFileSync(join(root, MANIFEST_PATH), "utf8"));
    return parsed.ok ? manifestBun(parsed.value) : null;
  } catch {
    return null;
  }
}

function formatHuman(
  issues: readonly DataIssue[],
  safety: readonly SafetyFinding[],
  fileCount: number | null,
  elapsedMs: number,
): string {
  const all = [...safety, ...issues];
  const errors = all.filter((i) => i.severity === "error").length;
  const warnings = all.length - errors;
  const lines: string[] = [];
  const label = (severity: "error" | "warning") => (severity === "error" ? "error  " : "warning");
  if (safety.length > 0) {
    lines.push("", "Safety");
    for (const f of safety) {
      lines.push(`         ${label(f.severity)}  ${f.code}  ${f.path !== undefined ? `${f.path}: ` : ""}${f.message}`);
    }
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
  const checked = fileCount === null ? "safety checked" : `${fileCount} files checked`;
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
  let bun: string | null;
  if (options.only !== "safety") {
    let files: Map<VaultPath, string>;
    try {
      files = await readVaultFiles(
        options.staged === true ? new GitIndexReader(root, options.run ?? runProcess) : new BunVaultReader(root),
      );
    } catch (error) {
      return { code: 2, out: `Can't read the Git index: ${error instanceof Error ? error.message : String(error)}` };
    }
    const snapshot = buildSnapshot(files);
    issues = snapshot.issues;
    fileCount = files.size;
    bun = manifestBun(snapshot.manifest);
  } else {
    bun = readManifestBun(root);
  }
  let safety: SafetyFinding[] = [];
  if (options.only !== "contract") {
    const context = options.safetyContext ?? ((v, b) => defaultSafetyContext(v, b, options.run ?? runProcess));
    safety = await checkSafety(context(root, bun));
  }
  const elapsedMs = Math.round(now() - started);
  const all = [...safety, ...issues];
  const errors = all.filter((i) => i.severity === "error").length;
  const code = errors > 0 ? 1 : 0;
  if (options.json) {
    const out = JSON.stringify(
      {
        vault: root,
        ...(options.staged === true ? { staged: true } : {}),
        ok: code === 0,
        summary: { files: fileCount, errors, warnings: all.length - errors, elapsedMs },
        safety,
        issues,
      },
      null,
      2,
    );
    return { code, out };
  }
  return { code, out: formatHuman(issues, safety, fileCount, elapsedMs) };
}
