/**
 * `lares hook pre-bash` policy (ADR 0009): denies shell commands that would push, add a remote, skip
 * hooks, move the hooks path, rewrite history, or remove or overwrite committed sources.
 * Pure and best-effort: it parses common shell syntax to catch accidents, not to sandbox an agent.
 */
import { isProtectedSource } from "./safety/sources.ts";

export type BashDecision = { readonly decision: "allow" } | { readonly decision: "deny"; readonly reason: string };

export interface BashContext {
  /** Absolute vault root, forward slashes. */
  readonly vault: string;
  /** Absolute working directory of the command, forward slashes. */
  readonly cwd: string;
  readonly workspaceRepo?: (cwd: string) => boolean;
}

type Token = { readonly kind: "word"; readonly value: string } | { readonly kind: "op"; readonly value: string };

const OPERATORS = ["&&", "||", ";;", ">>", "&>", ">&", ";", "|", "&", "(", ")", "\n", ">", "<"];

/** Splits a command line into words and operators, honoring quotes, escapes, `$(…)` and backticks. */
export function tokenize(command: string): Token[] {
  const tokens: Token[] = [];
  let word = "";
  let inWord = false;
  const flush = () => {
    if (inWord) tokens.push({ kind: "word", value: word });
    word = "";
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command.charAt(i);
    if (ch === "\\" && i + 1 < command.length) {
      // A line continuation disappears: it neither adds a character nor starts an (empty) word.
      if (command.charAt(i + 1) !== "\n") {
        word += command.charAt(i + 1);
        inWord = true;
      }
      i++;
    } else if (ch === "'") {
      const end = command.indexOf("'", i + 1);
      word += command.slice(i + 1, end === -1 ? undefined : end);
      inWord = true;
      i = end === -1 ? command.length : end;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < command.length && command.charAt(j) !== '"') {
        const escaped = command.charAt(j) === "\\" && j + 1 < command.length;
        if (escaped) j++;
        if (!escaped || command.charAt(j) !== "\n") word += command.charAt(j);
        j++;
      }
      inWord = true;
      i = j;
    } else if (ch === "`" || (ch === "$" && command.charAt(i + 1) === "(")) {
      // Command substitution: analyze its content as separate commands.
      flush();
      tokens.push({ kind: "op", value: ";" });
      if (ch === "$") i++;
    } else if (ch === " " || ch === "\t") {
      flush();
    } else if (ch === "#" && !inWord) {
      const end = command.indexOf("\n", i);
      i = end === -1 ? command.length : end - 1;
    } else if (/[0-9]/.test(ch) && !inWord && command.charAt(i + 1) === ">") {
      // A file descriptor before a redirection (`2>`): the `>` that follows is the operator.
    } else {
      const op = OPERATORS.find((o) => command.startsWith(o, i));
      if (op !== undefined) {
        flush();
        tokens.push({ kind: "op", value: op });
        i += op.length - 1;
      } else {
        word += ch;
        inWord = true;
      }
    }
  }
  flush();
  return tokens;
}

interface SimpleCommand {
  readonly words: readonly string[];
  /** Targets of `>`, `>>` and `&>` redirections. */
  readonly writes: readonly string[];
}

function splitCommands(tokens: readonly Token[]): SimpleCommand[] {
  const commands: SimpleCommand[] = [];
  let words: string[] = [];
  let writes: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as Token;
    if (token.kind === "op" && [">", ">>", "&>", ">&"].includes(token.value)) {
      const next = tokens[i + 1];
      if (next?.kind === "word") {
        writes.push(next.value);
        i++;
      }
    } else if (token.kind === "op" && token.value === "<") {
      i++;
    } else if (token.kind === "op") {
      if (words.length > 0 || writes.length > 0) commands.push({ words, writes });
      words = [];
      writes = [];
    } else {
      words.push(token.value);
    }
  }
  if (words.length > 0 || writes.length > 0) commands.push({ words, writes });
  return commands;
}

const WRAPPERS = new Set(["sudo", "env", "command", "exec", "nohup", "time", "nice", "doas", "xargs"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

function basename(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

/** Drops leading `VAR=value` assignments and wrappers such as `sudo` or `env`. */
function unwrap(words: readonly string[]): string[] {
  let rest = [...words];
  for (;;) {
    const first = rest[0];
    if (first === undefined) return rest;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) rest = rest.slice(1);
    else if (WRAPPERS.has(basename(first))) {
      rest = rest.slice(1);
      while (rest[0]?.startsWith("-") === true) rest = rest.slice(1);
    } else return rest;
  }
}

function deny(reason: string): BashDecision {
  return { decision: "deny", reason };
}

/** Vault-relative form of a path argument, or null when it is outside the vault. */
function vaultRelative(arg: string, ctx: BashContext): string | null {
  const vault = ctx.vault.replace(/\/+$/, "");
  let abs = arg.startsWith("/") ? arg : `${ctx.cwd.replace(/\/+$/, "")}/${arg}`;
  const parts: string[] = [];
  for (const part of abs.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  abs = `/${parts.join("/")}`;
  if (abs === vault) return "";
  return abs.startsWith(`${vault}/`) ? abs.slice(vault.length + 1) : null;
}

/**
 * True when the argument is a protected source, or contains some (`sources`, the vault root, a glob over it).
 * An empty argument names no file (macOS `sed -i ''`: no backup). Where a command does read it as the current
 * folder, pass it through {@link orCurrentFolder} first.
 */
function touchesSources(arg: string, ctx: BashContext): boolean {
  if (arg === "") return false;
  const rel = vaultRelative(arg, ctx);
  if (rel === null) return false;
  if (rel === "" || rel === "*" || rel === "sources" || rel === "sources/*") return true;
  return isProtectedSource(rel);
}

/** `git mv ''`, `git rm ''` (before Git 2.16) and `cp file ''` (macOS) act on the current folder. */
function orCurrentFolder(arg: string): string {
  return arg === "" ? "." : arg;
}

const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
const PROTECTED_CONFIG = /^(core\.hookspath|remote\..+|url\..+\.(push)?insteadof)$/i;
const CONFIG_READS = new Set(["--get", "--get-all", "--get-regexp", "--list", "-l", "get", "list", "--show-origin"]);

/** Short options of `git commit` that take a value (the rest of the cluster, or the next word). */
const COMMIT_VALUE_FLAGS = new Set(["m", "F", "C", "c", "t", "S"]);
const COMMIT_LONG_WITH_VALUE = new Set([
  "--message",
  "--file",
  "--reuse-message",
  "--reedit-message",
  "--template",
  "--author",
  "--date",
  "--cleanup",
  "--fixup",
  "--squash",
  "--trailer",
  "--pathspec-from-file",
]);

/** True when `git commit` arguments contain `-n` (`--no-verify`), skipping option values such as `-m "-n"`. */
function commitSkipsHooks(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--") return false;
    if (arg.startsWith("--")) {
      if (COMMIT_LONG_WITH_VALUE.has(arg)) i++;
      continue;
    }
    if (!arg.startsWith("-") || arg === "-") continue;
    for (let j = 1; j < arg.length; j++) {
      const flag = arg.charAt(j);
      if (flag === "n") return true;
      if (COMMIT_VALUE_FLAGS.has(flag)) {
        if (j === arg.length - 1 && flag !== "S") i++;
        break;
      }
    }
  }
  return false;
}

function checkGit(args: readonly string[], ctx: BashContext): BashDecision {
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "-c" || arg.startsWith("-c")) {
      const setting = arg === "-c" ? (args[i + 1] ?? "") : arg.slice(2);
      if (PROTECTED_CONFIG.test(setting.split("=")[0] ?? ""))
        return deny("Changing the hooks path or remotes is not allowed in a Lares vault.");
    }
    if (GIT_OPTIONS_WITH_VALUE.has(arg)) i++;
    else if (!arg.startsWith("-")) break;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (args.includes("--no-verify"))
    return deny("Skipping Git hooks (--no-verify) is not allowed: they are the vault's safety floor.");
  switch (sub) {
    case "push":
      return deny("A Lares vault is never pushed: it has no remote by design (ADR 0004).");
    case "remote":
      if (["add", "set-url", "rename"].includes(rest[0] ?? ""))
        return deny("A Lares vault never has a remote (ADR 0004).");
      return { decision: "allow" };
    case "config": {
      const key = rest.find((a) => PROTECTED_CONFIG.test(a));
      if (key !== undefined && !rest.some((a) => CONFIG_READS.has(a)))
        return deny(`Changing ${key} is not allowed in a Lares vault (hooks path and remotes are fixed).`);
      return { decision: "allow" };
    }
    case "commit":
      return commitSkipsHooks(rest)
        ? deny("Skipping Git hooks (commit -n) is not allowed: they are the vault's safety floor.")
        : { decision: "allow" };
    case "filter-branch":
    case "filter-repo":
      return deny("Rewriting history is not allowed in a Lares vault: committed sources are immutable.");
    case "rm":
      if (rest.some((a) => !a.startsWith("-") && touchesSources(orCurrentFolder(a), ctx)))
        return deny("Committed files under sources/ are immutable. Only sources/_drop/ may change.");
      return { decision: "allow" };
    case "mv": {
      const operands = rest.filter((a) => !a.startsWith("-"));
      if (operands.slice(0, -1).some((a) => touchesSources(orCurrentFolder(a), ctx)))
        return deny("Committed files under sources/ are immutable: they can't be moved or renamed.");
      return { decision: "allow" };
    }
    default:
      return { decision: "allow" };
  }
}

/**
 * Terminal apply is reserved for the vault owner's terminal. The CLI independently rejects a digest
 * passed on argv for sensitive plans, so the hook need not fetch a release or trust a saved summary.
 */
function checkLares(words: readonly string[]): BashDecision {
  const executable = basename((words[0] ?? "").replaceAll("\\", "/"));
  let args = words.slice(1);
  if (executable === "bun" || executable === "bun.exe") {
    if (args[0] === "run" && args[1] === "lares") args = args.slice(2);
    else {
      const cli = args.findIndex((word) => /(?:^|[\\/])(?:main\.ts|lares(?:\.cmd)?)$/.test(word));
      if (cli < 0) return { decision: "allow" };
      args = args.slice(cli + 1);
    }
  } else if (executable !== "lares" && executable !== "lares.cmd") return { decision: "allow" };
  const [op, sub] = args;
  const approval = args.indexOf("--approve");
  if (
    op === "setup" ||
    ((op === "upgrade" || op === "reset-app") &&
      sub === "apply" &&
      (args.includes("--terminal") || approval < 0 || !/^ordinary:[a-f0-9]{64}$/.test(args[approval + 1] ?? "")))
  ) {
    return deny(
      "Review and confirm this Lares operation in your own terminal. Agent apply accepts an ordinary plan digest only.",
    );
  }
  return { decision: "allow" };
}

function checkCommand(command: SimpleCommand, ctx: BashContext, depth: number): BashDecision {
  for (const target of command.writes) {
    if (touchesSources(target, ctx))
      return deny("Committed files under sources/ are immutable: don't redirect output into them.");
  }
  const words = unwrap(command.words);
  const lares = checkLares(words);
  if (lares.decision === "deny") return lares;
  const name = basename(words[0] ?? "");
  const args = words.slice(1);
  const operands = args.filter((a) => !a.startsWith("-"));
  const immutable = "Committed files under sources/ are immutable. Only sources/_drop/ may change.";

  if (SHELLS.has(name) || name === "eval") {
    const script = name === "eval" ? args.join(" ") : args[args.indexOf("-c") + 1];
    if (script !== undefined && (name === "eval" || args.includes("-c")) && depth < 3)
      return analyzeBash(script, ctx, depth + 1);
    return { decision: "allow" };
  }
  switch (name) {
    case "git":
      return checkGit(args, ctx);
    case "rm":
    case "unlink":
    case "shred":
    case "truncate":
      return operands.some((a) => touchesSources(a, ctx)) ? deny(immutable) : { decision: "allow" };
    case "mv":
      return operands.slice(0, -1).some((a) => touchesSources(a, ctx)) ? deny(immutable) : { decision: "allow" };
    case "cp":
    case "install":
    case "ln":
      return operands.length > 1 && touchesSources(orCurrentFolder(operands[operands.length - 1] as string), ctx)
        ? deny(immutable)
        : { decision: "allow" };
    case "tee":
      return operands.some((a) => touchesSources(a, ctx)) ? deny(immutable) : { decision: "allow" };
    case "sed":
    case "perl": {
      // macOS sed also edits in place with -I. In perl, -I only adds a library folder.
      const inPlace = name === "sed" ? /^-[A-Za-z]*[iI]/ : /^-[A-Za-z]*i/;
      return args.some((a) => inPlace.test(a) || a.startsWith("--in-place")) &&
        operands.some((a) => touchesSources(a, ctx))
        ? deny(immutable)
        : { decision: "allow" };
    }
    default:
      return { decision: "allow" };
  }
}

/** Decides whether a shell command may run in the vault. The first denied part wins. */
export function analyzeBash(command: string, ctx: BashContext, depth = 0): BashDecision {
  const commands = splitCommands(tokenize(command));
  // An exception is limited to one plain command with an unambiguous checkout.
  // Never infer repository identity across shell state, substitutions or Git overrides.
  if (depth === 0 && ctx.workspaceRepo && commands.length === 1 && !/[\n`$;&|<>*?{}()~\\]/.test(command)) {
    const words = commands[0]?.words ?? [];
    if (words[0] === "git") {
      const explicit = words[1] === "-C";
      const op = words[explicit ? 3 : 1];
      const path = explicit ? words[2] : ".";
      if (path && (op === "push" || op === "remote") && !words.includes("--no-verify") && ctx.workspaceRepo(path))
        return { decision: "allow" };
    }
  }
  for (const simple of commands) {
    const decision = checkCommand(simple, ctx, depth);
    if (decision.decision === "deny") return decision;
  }
  return { decision: "allow" };
}
