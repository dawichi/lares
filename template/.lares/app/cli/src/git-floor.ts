/**
 * The Git floor (ADR 0009, LARES-014): what `.lares/hooks/pre-commit` runs, and `lares hooks install`.
 * It holds for every agent and for the user, with or without an agent adapter.
 */
import { chmodSync, existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseAddedLines, SECRET_RULES, type SecretFinding, scanLines } from "@lares/core";
import { type CommandResult, doctor, isVault } from "./doctor.ts";
import { type Runner, runProcess } from "./process.ts";
import { HOOKS_PATH, REQUIRED_HOOKS } from "./safety.ts";

export interface GitFloorOptions {
  readonly vault: string;
  readonly run?: Runner;
}

/** Secret findings in the lines the staged diff adds (pre-existing text is not re-scanned). */
export async function scanStagedDiff(vault: string, run: Runner): Promise<SecretFinding[] | null> {
  const diff = await run(
    [
      "git",
      "-c",
      "core.quotePath=false",
      "diff",
      "--cached",
      "-U0",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--diff-filter=ACMRT",
    ],
    { cwd: vault },
  );
  if (diff === null || diff.code !== 0) return null;
  return parseAddedLines(diff.stdout).flatMap((file) => scanLines(file.path, file.lines));
}

/** `lares hook git-pre-commit`: contract and safety on the index, plus the secret scan. Exit 1 blocks the commit. */
export async function gitPreCommit(options: GitFloorOptions): Promise<CommandResult> {
  const run = options.run ?? runProcess;
  const vault = resolve(options.vault);
  const checked = await doctor({ vault, json: false, staged: true, run });
  if (checked.code === 2) return { code: 2, out: `lares pre-commit: ${checked.out}` };
  const findings = await scanStagedDiff(vault, run);
  if (findings === null) return { code: 2, out: "lares pre-commit: could not read the staged diff." };

  const parts: string[] = [];
  if (checked.code !== 0) parts.push(checked.out);
  if (findings.length > 0) {
    parts.push(
      [
        "Possible secrets in the staged changes:",
        ...findings.map((f) => `  ${f.path}:${f.line}:${f.column}  ${f.rule}  ${SECRET_RULES[f.rule]}: ${f.hint}`),
        'Store a reference instead, for example "card ending in 1234" or "in the password manager".',
      ].join("\n"),
    );
  }
  if (parts.length === 0) return { code: 0, out: "" };
  return { code: 1, out: ["lares pre-commit: commit blocked.", ...parts].join("\n\n") };
}

/** `lares hooks install`: points `core.hooksPath` at `.lares/hooks` and makes the hooks executable. */
export async function installHooks(vaultArg: string, run: Runner = runProcess): Promise<CommandResult> {
  const vault = resolve(vaultArg);
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${vault} (no .lares/ folder).` };
  const top = await run(["git", "rev-parse", "--show-toplevel"], { cwd: vault });
  if (top === null) return { code: 2, out: "git could not be run. Install Git and retry." };
  if (top.code !== 0 || realpathSync(top.stdout.trim()) !== realpathSync(vault)) {
    return { code: 2, out: `The vault must be the root of its own Git repository: ${vault}` };
  }
  const missing = REQUIRED_HOOKS.filter((hook) => !existsSync(join(vault, HOOKS_PATH, hook)));
  if (missing.length > 0) {
    return {
      code: 2,
      out: `Missing hook scripts in ${HOOKS_PATH}: ${missing.join(", ")}. Restore the framework files.`,
    };
  }
  if (process.platform !== "win32") {
    for (const hook of REQUIRED_HOOKS) chmodSync(join(vault, HOOKS_PATH, hook), 0o755);
  }
  const set = await run(["git", "config", "--local", "core.hooksPath", HOOKS_PATH], { cwd: vault });
  if (set === null || set.code !== 0) return { code: 2, out: `git config failed: ${set?.stderr ?? ""}`.trim() };
  return { code: 0, out: `Git hooks installed: core.hooksPath = ${HOOKS_PATH} (${REQUIRED_HOOKS.join(", ")}).` };
}
