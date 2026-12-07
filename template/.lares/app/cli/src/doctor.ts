/** `lares doctor`: validates the vault contract (LARES-005). Safety checks arrive in LARES-010. */
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildSnapshot, type DataIssue, readVaultFiles } from "@lares/core";
import { BunVaultReader } from "./fs-reader.ts";

export interface CommandResult {
  readonly code: number;
  readonly out: string;
}

export interface DoctorOptions {
  readonly vault: string;
  readonly json: boolean;
  /** Injected for deterministic tests. */
  readonly now?: () => number;
}

export function isVault(dir: string): boolean {
  return existsSync(dir) && statSync(dir).isDirectory() && existsSync(join(dir, ".lares"));
}

function formatHuman(issues: readonly DataIssue[], fileCount: number, elapsedMs: number): string {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  const lines: string[] = [];
  let current = "";
  for (const issue of issues) {
    if (issue.path !== current) {
      current = issue.path;
      lines.push("", current);
    }
    const where = issue.line !== undefined ? `${issue.line}`.padStart(5) : "     ";
    lines.push(`  ${where}  ${issue.severity === "error" ? "error  " : "warning"}  ${issue.code}  ${issue.message}`);
  }
  const summary =
    issues.length === 0
      ? `✓ No issues in ${fileCount} files (${elapsedMs} ms).`
      : `${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"} in ${new Set(issues.map((i) => i.path)).size} files; ${fileCount} files checked (${elapsedMs} ms).`;
  return [...lines, "", summary].join("\n").replace(/^\n/, "");
}

export async function doctor(options: DoctorOptions): Promise<CommandResult> {
  const now = options.now ?? (() => performance.now());
  const root = resolve(options.vault);
  if (!isVault(root)) {
    return { code: 2, out: `Not a Lares vault: ${root} (no .lares/ folder). Use --vault <path>.` };
  }
  const started = now();
  const files = await readVaultFiles(new BunVaultReader(root));
  const snapshot = buildSnapshot(files);
  const elapsedMs = Math.round(now() - started);
  const errors = snapshot.issues.filter((i) => i.severity === "error").length;
  const code = errors > 0 ? 1 : 0;
  if (options.json) {
    const out = JSON.stringify(
      {
        vault: root,
        ok: code === 0,
        summary: { files: files.size, errors, warnings: snapshot.issues.length - errors, elapsedMs },
        issues: snapshot.issues,
      },
      null,
      2,
    );
    return { code, out };
  }
  return { code, out: formatHuman(snapshot.issues, files.size, elapsedMs) };
}
