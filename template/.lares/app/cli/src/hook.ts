/**
 * `lares hook <event>`: agent-agnostic hook logic (ADR 0009, ADR 0017). Agent adapters translate their
 * native payload into a normalized event on stdin and map the normalized decision on stdout back.
 * Protocol: docs/architecture/core-cli-hooks.md ("Hook protocol").
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  analyzeBash,
  BACKUP_STATUS_PATH,
  buildSnapshot,
  type DataIssue,
  MANIFEST_PATH,
  parseYamlMapping,
  readVaultFiles,
  relativeToVault,
  SECRET_RULES,
  type SecretFinding,
  scanText,
  today,
  type VaultPath,
} from "@lares/core";
import type { CommandResult } from "./doctor.ts";
import { BunVaultReader, hostPathStyle } from "./fs-reader.ts";
import { type Runner, runProcess } from "./process.ts";
import { checkSafety, defaultSafetyContext } from "./safety.ts";
import { resolveDate } from "./today.ts";
import { readTurnState, writeTurnState } from "./turn-state.ts";

export const HOOK_EVENTS = ["pre-write", "pre-bash", "post-write", "turn-end", "session-start"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

/** The normalized event adapters send on stdin. */
export interface HookInput {
  readonly event?: string;
  readonly agent?: string;
  /** pre-write: the files about to be written, with the text being added (whole file or added lines). */
  readonly writes?: readonly { readonly path: string; readonly content?: string }[];
  /** post-write: the files that were written or deleted. */
  readonly paths?: readonly string[];
  /** pre-bash: the shell command. */
  readonly command?: string;
  /** pre-bash: the command's working directory (default: the vault root). */
  readonly cwd?: string;
  /** turn-end: true when the agent is continuing because turn-end asked it to (a retry). */
  readonly continued?: boolean;
}

export type HookDecision =
  | { readonly decision: "allow"; readonly context?: string; readonly feedback?: string }
  | { readonly decision: "deny"; readonly reason: string }
  | { readonly decision: "continue"; readonly reason: string }
  | { readonly decision: "done"; readonly context?: string; readonly reason?: string };

export interface HookOptions {
  readonly vault: string;
  readonly run?: Runner;
}

export const MAX_COMMIT_RETRIES = 2;

function toVaultRelative(vault: string, path: string): string | null {
  const result = relativeToVault(resolve(vault, path), vault, hostPathStyle());
  return result.ok ? result.path : null;
}

function describeFindings(findings: readonly SecretFinding[]): string {
  const lines = findings.map((f) => `- ${f.path}:${f.line}:${f.column} ${f.rule} (${SECRET_RULES[f.rule]}): ${f.hint}`);
  return [
    "Possible secrets in the text being written:",
    ...lines,
    'Store a reference instead of the value, for example "card ending in 1234", "ES91 …1332" or "in the password manager".',
  ].join("\n");
}

/**
 * The pre-write rules: where an agent may write, and the secret scan of the content. Exported because
 * `lares import` must run exactly these checks before it writes (spec/finance-ledger.md, Imports).
 */
export function writeProblems(vault: string, writes: readonly { path: string; content?: string }[]): string[] {
  const problems: string[] = [];
  const findings: SecretFinding[] = [];
  for (const write of writes) {
    const rel = toVaultRelative(vault, write.path);
    if (rel === null) {
      problems.push(`${write.path}: outside the vault. Agents write only inside the vault.`);
      continue;
    }
    if (rel === ".git" || rel.startsWith(".git/")) {
      problems.push(`${rel}: the Git directory is managed by Git, not written directly.`);
      continue;
    }
    if (rel === ".lares/upstream.lock") {
      problems.push(`${rel}: written only by /setup, /upgrade and /reset-app.`);
      continue;
    }
    if (rel === ".lares/app" || rel.startsWith(".lares/app/")) {
      // Framework code is excluded from the secret scan, so agents must not write it: only `lares upgrade` does.
      problems.push(
        `${rel}: .lares/app/ is framework code, changed only by \`lares upgrade\`. Record local changes in .lares/CHANGES.md.`,
      );
      continue;
    }
    if (rel === BACKUP_STATUS_PATH) {
      // doctor trusts this file for backup freshness: only `lares backup` writes it.
      problems.push(`${rel}: written only by \`lares backup\`.`);
      continue;
    }
    if (rel.startsWith("sources/") && !rel.startsWith("sources/_drop/")) {
      problems.push(`${rel}: sources are immutable. Put new raw material in sources/_drop/.`);
      continue;
    }
    findings.push(...scanText(rel, write.content ?? ""));
  }
  if (findings.length > 0) problems.push(describeFindings(findings));
  return problems;
}

function preWrite(input: HookInput, vault: string): HookDecision {
  const problems = writeProblems(vault, input.writes ?? []);
  return problems.length > 0 ? { decision: "deny", reason: problems.join("\n") } : { decision: "allow" };
}

/**
 * Contract errors in the given files, after applying `overrides` (vault-relative path → new text) to the
 * vault as read from disk. The post-write check, exported for `lares import`.
 */
export async function contractErrors(
  vault: string,
  paths: readonly string[],
  overrides: ReadonlyMap<string, string> = new Map(),
): Promise<DataIssue[]> {
  const files = new Map(await readVaultFiles(new BunVaultReader(vault)));
  for (const [path, text] of overrides) files.set(path as VaultPath, text);
  const touched = new Set(paths);
  return buildSnapshot(files).issues.filter((i) => touched.has(i.path) && i.severity === "error");
}

function preBash(input: HookInput, vault: string): HookDecision {
  const posix = (p: string) => p.replaceAll("\\", "/");
  const result = analyzeBash(input.command ?? "", {
    vault: posix(resolve(vault)),
    cwd: posix(resolve(vault, input.cwd ?? ".")),
  });
  return result.decision === "deny" ? { decision: "deny", reason: result.reason } : { decision: "allow" };
}

async function postWrite(input: HookInput, vault: string): Promise<HookDecision> {
  const written = (input.paths ?? []).map((p) => toVaultRelative(vault, p)).filter((p): p is string => p !== null);
  const state = readTurnState(vault);
  writeTurnState(vault, { ...state, paths: [...state.paths, ...written] });
  const issues = await contractErrors(vault, written);
  if (issues.length === 0) return { decision: "allow" };
  return {
    decision: "allow",
    feedback: [
      "Contract issues in the files just written (the commit at the end of the turn will be blocked until they are fixed):",
      ...issues.map((i) => `- ${i.path}${i.line !== undefined ? `:${i.line}` : ""} ${i.code}: ${i.message}`),
    ].join("\n"),
  };
}

/** The commit trailer naming the agent of a turn (ADR 0017); read by the Changes view (LARES-043). */
export const AGENT_TRAILER = "Lares-Agent";
/** The trailer of a commit that includes a `lares import` (spec/finance-ledger.md). */
export const IMPORT_TRAILER = "Lares-Import";

/** A deterministic commit message from the committed paths. */
export function commitMessage(paths: readonly string[]): string {
  if (paths.length === 1) return `lares: update ${paths[0]}`;
  const groups = [
    ...new Set(paths.map((p) => (p.startsWith("areas/") ? p.split("/").slice(0, 2).join("/") : p.split("/")[0]))),
  ].sort();
  const shown = groups.length > 3 ? `${groups.slice(0, 3).join(", ")}, …` : groups.join(", ");
  return `lares: update ${paths.length} files (${shown})`;
}

async function turnEnd(input: HookInput, vault: string, run: Runner): Promise<HookDecision> {
  const state = readTurnState(vault);
  const retries = input.continued === true ? state.retries : 0;
  // Literal pathspecs, so an agent-written name like `*.md` is never a glob. Not for check-ignore, which takes
  // paths (not pathspecs) and refuses the literal magic.
  const git = (args: readonly string[], stdin?: string, literal = true) =>
    run(["git", "-c", "core.quotePath=false", ...args], {
      cwd: vault,
      ...(literal ? { env: { GIT_LITERAL_PATHSPECS: "1" } } : {}),
      ...(stdin !== undefined ? { stdin } : {}),
    });
  const gitFailed = (what: string, result: { stdout: string; stderr: string; code: number } | null): HookDecision => ({
    decision: "done",
    reason: `Nothing was committed: \`git ${what}\` failed (${result === null ? "could not be run" : `exit ${result.code}: ${`${result.stderr}${result.stdout}`.trim()}`}). Nothing was reset: check \`git status\` for what is staged, and tell the user.`,
  });

  if (state.paths.length === 0) {
    if (retries !== state.retries) writeTurnState(vault, { ...state, retries });
    return { decision: "done" };
  }
  // Only paths that still exist or are tracked (a deletion), and that Git does not ignore.
  const tracked = await git(["ls-files", "-z", "--", ...state.paths]);
  if (tracked === null || tracked.code !== 0) return gitFailed("ls-files", tracked);
  const trackedSet = new Set(tracked.stdout.split("\0").filter(Boolean));
  const candidates = state.paths.filter((p) => existsSync(resolve(vault, p)) || trackedSet.has(p));
  // check-ignore exits 0 when some path is ignored and 1 when none is; anything else is a failure.
  const ignoredOut =
    candidates.length > 0 ? await git(["check-ignore", "-z", "--stdin"], `${candidates.join("\0")}\0`, false) : null;
  if (candidates.length > 0 && (ignoredOut === null || (ignoredOut.code !== 0 && ignoredOut.code !== 1)))
    return gitFailed("check-ignore", ignoredOut);
  const ignored = new Set((ignoredOut?.stdout ?? "").split("\0").filter(Boolean));
  const eligible = candidates.filter((p) => !ignored.has(p));
  if (eligible.length === 0) {
    writeTurnState(vault, { paths: [], retries: 0 });
    return { decision: "done" };
  }
  // Changes the owner staged in the same files would be swept into the agent's commit (`--only` commits the whole
  // file): leave those files out and say why. Git decides what is staged, path by path, never a comparison of
  // file names here (macOS can hand back a name in NFC or NFD). A staged path is the owner's unless Git reports
  // exactly the index entry this hook recorded after its own `git add` (a blocked commit leaves that staged).
  const ours = state.staged ?? {};
  const entryOf = async (p: string) => {
    const r = await git(["ls-files", "-s", "-z", "--", p]);
    return r === null || r.code !== 0 ? { failed: r } : { entry: r.stdout };
  };
  const held: string[] = [];
  const paths: string[] = [];
  for (const p of eligible) {
    const cached = await git(["diff", "--cached", "--quiet", "--", p]);
    if (cached === null || (cached.code !== 0 && cached.code !== 1)) return gitFailed("diff --cached", cached);
    const recorded = ours[p];
    if (cached.code === 1 && recorded === undefined) {
      held.push(p);
      continue;
    }
    if (cached.code === 1) {
      const now = await entryOf(p);
      if ("failed" in now) return gitFailed("ls-files", now.failed);
      (now.entry === recorded ? paths : held).push(p);
      continue;
    }
    paths.push(p);
  }
  const heldNote =
    held.length > 0
      ? `Not committed: ${held.join(", ")} also had changes the user staged themselves, which an automatic commit would include. Ask the user to commit or unstage their staged changes; the agent's changes are committed at the end of a later turn.`
      : "";
  if (paths.length === 0) {
    writeTurnState(vault, { ...state, paths: held, retries: 0 });
    return { decision: "done", reason: heldNote };
  }

  const identity = await git(["var", "GIT_COMMITTER_IDENT"]);
  if (identity === null || identity.code !== 0) {
    return {
      decision: "done",
      reason:
        "Nothing was committed: Git has no user identity. Set it with `git config user.name` and `git config user.email`.",
    };
  }
  // The index is never reset: the owner may stage something at any moment. If no commit follows, what this hook
  // staged stays staged, and the entries recorded here let the next attempt tell it from the owner's staging.
  const add = await git(["add", "-A", "--", ...paths]);
  const staging: Record<string, string> = {};
  let staged: string[] = [];
  if (add !== null && add.code === 0) {
    for (const p of paths) {
      const now = await entryOf(p);
      if ("failed" in now) return gitFailed("ls-files", now.failed);
      staging[p] = now.entry;
    }
    const changed = await git(["diff", "--cached", "--name-only", "-z", "--", ...paths]);
    if (changed === null || changed.code !== 0) {
      writeTurnState(vault, { ...state, staged: { ...ours, ...staging } });
      return gitFailed("diff --cached", changed);
    }
    staged = changed.stdout.split("\0").filter(Boolean);
    if (staged.length === 0) {
      writeTurnState(vault, { paths: held, retries: 0 });
      return held.length > 0 ? { decision: "done", reason: heldNote } : { decision: "done" };
    }
  }
  const message = commitMessage(staged.length > 0 ? staged : paths);
  // `--only` commits just these paths, so changes the user staged themselves stay out of the commit.
  // ADR 0017: the agent's name goes in a trailer, which the dashboard's Changes view shows.
  // `lares import` runs since the last commit add one `Lares-Import:` trailer each (mapping, source SHA-256).
  const trailers = [
    ...(/^[a-z0-9-]{1,40}$/.test(input.agent ?? "") ? [`${AGENT_TRAILER}: ${input.agent}`] : []),
    ...(state.imports ?? []).map((i) => `${IMPORT_TRAILER}: ${i.mapping} ${i.sha256}`),
  ];
  const trailer = trailers.length > 0 ? ["-m", trailers.join("\n")] : [];
  const commit =
    add?.code === 0 ? await git(["commit", "-q", "--only", "-m", message, ...trailer, "--", ...paths]) : add;
  if (commit !== null && commit.code === 0) {
    writeTurnState(vault, { paths: held, retries: 0 });
    return {
      decision: "done",
      context: `Committed: ${message}`,
      ...(held.length > 0 ? { reason: heldNote } : {}),
    };
  }

  const output = `${commit?.stdout ?? ""}${commit?.stderr ?? ""}`.trim() || "git commit could not be run";
  const attempts = retries + 1;
  // A failed `git add` records nothing: whatever it staged counts as the owner's from now on.
  const kept = { ...state, staged: { ...ours, ...staging } };
  const indexNote = `\nNothing was unstaged: check \`git status\`. ${paths.join(", ")} may be staged; the user can commit them, or unstage them with \`git restore --staged\`.`;
  if (attempts <= MAX_COMMIT_RETRIES) {
    writeTurnState(vault, { ...kept, retries: attempts });
    return {
      decision: "continue",
      reason: `The automatic commit was blocked (retry ${attempts} of ${MAX_COMMIT_RETRIES}). Fix these issues, then finish the turn again:\n${output}`,
    };
  }
  writeTurnState(vault, { ...kept, retries: 0 });
  return {
    decision: "done",
    reason: `Nothing was committed after ${MAX_COMMIT_RETRIES} retries; the automatic commit tries again at the end of the next turn. Tell the user about these issues:\n${output}${indexNote}`,
  };
}

async function sessionStart(vault: string, run: Runner): Promise<HookDecision> {
  const snapshot = buildSnapshot(await readVaultFiles(new BunVaultReader(vault)));
  const errors = snapshot.issues.filter((i) => i.severity === "error").length;
  const warnings = snapshot.issues.length - errors;
  const bun = snapshot.manifest?.["bun"];
  const safety = await checkSafety(defaultSafetyContext(vault, typeof bun === "string" ? bun : null, run));
  const safetyErrors = safety.filter((f) => f.severity === "error");
  // The raw manifest gives the name even when the manifest fails its schema (doctor reports that).
  const manifestFile = resolve(vault, MANIFEST_PATH);
  const raw = parseYamlMapping(existsSync(manifestFile) ? readFileSync(manifestFile, "utf8") : "");
  const vaultInfo = raw.ok ? raw.value["vault"] : undefined;
  const nameValue =
    typeof vaultInfo === "object" && vaultInfo !== null ? (vaultInfo as Record<string, unknown>)["name"] : undefined;
  const name = typeof nameValue === "string" ? nameValue : "vault";
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const pending = readTurnState(vault).paths.length;
  const resolved = resolveDate(snapshot, {});
  const report = "date" in resolved ? today(snapshot, resolved.date) : null;
  const parts = [
    `Lares vault "${name}"`,
    ...(report === null
      ? []
      : [`${report.date}: ${report.overdue.length} overdue, ${report.dueToday.length} due today (lares today)`]),
    `data issues: ${plural(errors, "error")}, ${plural(warnings, "warning")}`,
    safetyErrors.length === 0
      ? "safety: ok"
      : `safety: ${safetyErrors.map((f) => f.code).join(", ")} (run lares doctor)`,
    ...(pending > 0 ? [`${pending} agent-written paths not yet committed`] : []),
  ];
  return { decision: "allow", context: `${parts.join("; ")}.` };
}

/** Runs one hook. Malformed input exits 2, which adapters must treat as a denial (hooks fail loudly). */
export async function hook(event: string, stdin: string, options: HookOptions): Promise<CommandResult> {
  if (!(HOOK_EVENTS as readonly string[]).includes(event)) {
    return { code: 2, out: `Unknown hook event: ${event}. Expected one of: ${HOOK_EVENTS.join(", ")}.` };
  }
  let input: HookInput;
  try {
    input = stdin.trim() === "" ? {} : (JSON.parse(stdin) as HookInput);
    if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("not an object");
  } catch {
    return { code: 2, out: `lares hook ${event}: stdin must be a JSON object (the normalized hook event).` };
  }
  const vault = resolve(options.vault);
  if (!existsSync(resolve(vault, ".lares"))) {
    return { code: 2, out: `lares hook ${event}: not a Lares vault: ${vault}` };
  }
  const run = options.run ?? runProcess;
  let decision: HookDecision;
  switch (event as HookEvent) {
    case "pre-write":
      decision = preWrite(input, vault);
      break;
    case "pre-bash":
      decision = preBash(input, vault);
      break;
    case "post-write":
      decision = await postWrite(input, vault);
      break;
    case "turn-end":
      decision = await turnEnd(input, vault, run);
      break;
    case "session-start":
      decision = await sessionStart(vault, run);
      break;
  }
  return { code: 0, out: JSON.stringify(decision) };
}
