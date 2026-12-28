/**
 * `lares hook pre-bash` policy (ADR 0009): denies shell commands that would push, add a remote, skip
 * hooks, move the hooks path, rewrite history, or remove or overwrite committed sources.
 * Pure and best-effort: it parses common shell syntax to catch accidents, not to sandbox an agent.
 */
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
  /** True when the command reads the output of the one before it (`a | b`). */
  readonly piped?: boolean;
}

function splitCommands(tokens: readonly Token[]): SimpleCommand[] {
  const commands: SimpleCommand[] = [];
  let words: string[] = [];
  let writes: string[] = [];
  let piped = false;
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
      if (words.length > 0 || writes.length > 0) commands.push({ words, writes, ...(piped ? { piped } : {}) });
      words = [];
      writes = [];
      piped = token.value === "|";
    } else {
      words.push(token.value);
    }
  }
  if (words.length > 0 || writes.length > 0) commands.push({ words, writes, ...(piped ? { piped } : {}) });
  return commands;
}

/**
 * Commands that run another command given as their arguments. `values`: options that take the next word as their
 * value; `positional`: words before the command (`timeout 5 rm …`); `script`: options whose value is a shell command
 * line (`flock -c "…"`, `su -c "…"`, `env -S "…"`), analyzed like `sh -c`.
 */
interface WrapperSpec {
  readonly values?: readonly string[];
  readonly positional?: number;
  readonly script?: readonly string[];
}
const WRAPPERS: Readonly<Record<string, WrapperSpec>> = {
  sudo: {
    values: [
      ...["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-U", "-T", "-R"],
      ...["--user", "--group", "--chdir", "--host", "--prompt", "--role", "--type", "--other-user"],
      ...["--command-timeout", "--close-from", "--chroot"],
    ],
  },
  doas: { values: ["-u", "-C"] },
  env: { values: ["-u", "--unset", "-C", "--chdir"], script: ["-S", "--split-string"] },
  command: {},
  builtin: {},
  exec: { values: ["-a"] },
  nohup: {},
  time: { values: ["-f", "--format", "-o", "--output"] },
  nice: { values: ["-n", "--adjustment"] },
  ionice: { values: ["-c", "--class", "-n", "--classdata", "-p", "--pid", "-P", "--pgid", "-u", "--uid"] },
  timeout: { values: ["-s", "--signal", "-k", "--kill-after"], positional: 1 },
  stdbuf: { values: ["-i", "-o", "-e", "--input", "--output", "--error"] },
  chrt: { positional: 1 },
  taskset: { positional: 1 },
  setsid: {},
  caffeinate: { values: ["-t", "-w"] },
  chronic: {},
  unbuffer: {},
  busybox: {},
  toybox: {},
  watch: { values: ["-n", "--interval"] },
  flock: { values: ["-w", "--timeout", "-E", "--conflict-exit-code"], positional: 1, script: ["-c", "--command"] },
  su: { values: ["-s", "--shell", "-g", "--group", "-G", "--supp-group"], script: ["-c", "--command"] },
  script: { values: ["-t", "--timing", "-T", "-I", "-O", "-B", "-E", "-m"], script: ["-c", "--command"] },
  xargs: {
    values: [
      ...["-I", "-L", "-n", "-P", "-s", "-d", "-E", "-a"],
      ...["--max-args", "--max-procs", "--max-chars", "--delimiter", "--eof", "--arg-file", "--max-lines"],
    ],
  },
};
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

function basename(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

/**
 * The name a command runs as: `/bin/rm`, `RM` (case-insensitive file systems find the same program) and `rm.exe` are
 * all `rm`.
 */
function commandName(word: string): string {
  return basename(word.replaceAll("\\", "/"))
    .toLowerCase()
    .replace(/\.exe$/, "");
}

interface Unwrapped {
  readonly words: string[];
  /** A shell command line a wrapper runs (`su -c`, `flock -c`, `env -S`). */
  readonly script?: string;
  /** True when `xargs` adds words read from its input. */
  readonly xargs: boolean;
}

/** Drops leading `VAR=value` assignments and wrappers such as `sudo` or `env`, with their options. */
function unwrap(words: readonly string[]): Unwrapped {
  let rest = [...words];
  let xargs = false;
  for (;;) {
    const first = rest[0];
    if (first === undefined) return { words: rest, xargs };
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) {
      rest = rest.slice(1);
      continue;
    }
    const name = commandName(first);
    const spec = WRAPPERS[name];
    if (spec === undefined) return { words: rest, xargs };
    if (name === "xargs") xargs = true;
    rest = rest.slice(1);
    while (rest[0]?.startsWith("-") === true && rest[0] !== "-") {
      const option = rest[0];
      rest = rest.slice(1);
      if (option === "--") break;
      const [flag, inline] = option.startsWith("--") ? (option.split(/=(.*)/s) as [string, string?]) : [option];
      if (spec.script?.includes(flag) === true) {
        const script = inline ?? rest[0];
        if (script !== undefined) return { words: [], script, xargs };
      }
      // `-u root`, `--user root`; `-uroot` and `--user=root` carry their value.
      if (inline === undefined && spec.values?.includes(flag) === true) rest = rest.slice(1);
    }
    rest = rest.slice(spec.positional ?? 0);
  }
}

function deny(reason: string): BashDecision {
  return { decision: "deny", reason };
}

/** An absolute path with `.` and `..` resolved, forward slashes. */
function absolute(arg: string, cwd: string): string {
  const abs = arg.startsWith("/") ? arg : `${cwd.replace(/\/+$/, "")}/${arg}`;
  const parts: string[] = [];
  for (const part of abs.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/**
 * Vault-relative form of a path argument, or null when it is outside the vault. The vault prefix is compared without
 * case: on a case-insensitive file system (macOS, Windows) `/Users/x/VAULT/sources` is the vault's own folder. Being
 * stricter than a case-sensitive system only refuses more.
 */
function vaultRelative(arg: string, ctx: BashContext): string | null {
  const vault = ctx.vault.replace(/\/+$/, "");
  const abs = absolute(arg, ctx.cwd);
  if (abs.toLowerCase() === vault.toLowerCase()) return "";
  return abs.toLowerCase().startsWith(`${vault.toLowerCase()}/`) ? abs.slice(vault.length + 1) : null;
}

/** A glob segment (`*`, `?`, `[…]`, `{a,b}`) as a case-insensitive regular expression, or null when it has none. */
function globPattern(segment: string): RegExp | null {
  if (!/[*?[{]/.test(segment)) return null;
  let source = "";
  for (let i = 0; i < segment.length; i++) {
    const ch = segment.charAt(i);
    if (ch === "*") source += ".*";
    else if (ch === "?") source += ".";
    else if (ch === "[") {
      const end = segment.indexOf("]", i + 2);
      if (end === -1) source += "\\[";
      else {
        const body = segment
          .slice(i + 1, end)
          .replace(/^!/, "^")
          .replace(/\\/g, "\\\\");
        source += `[${body}]`;
        i = end;
      }
    } else if (ch === "{" || ch === "}" || ch === ",") source += ch === "{" ? "(?:" : ch === "}" ? ")" : "|";
    else source += ch.replace(/[.+^$()|\\]/g, "\\$&");
  }
  try {
    return new RegExp(`^(?:${source})$`, "i");
  } catch {
    return /^/; // a pattern this parser can't read could match anything
  }
}

/** Whether one path segment, glob or name, can name `literal`: without case, and without trailing dots or spaces. */
function canName(segment: string, literal: string): boolean {
  const glob = globPattern(segment);
  if (glob !== null) return glob.test(literal);
  return segment.toLowerCase().replace(/[. ]+$/, "") === literal;
}

/**
 * True when the argument is a protected source, or may contain some: `sources`, the vault root, a glob that can match
 * them (`*`, `s*`, `[Ss]ources/*`, `*` + `/a.csv`), or `Sources/…` on a case-insensitive file system. Only
 * `sources/_drop/…`, written exactly so, is exempt.
 * An empty argument names no file (macOS `sed -i ''`: no backup). Where a command does read it as the current
 * folder, pass it through {@link orCurrentFolder} first.
 */
function touchesSources(arg: string, ctx: BashContext): boolean {
  if (arg === "") return false;
  const rel = vaultRelative(arg, ctx);
  if (rel === null) return false;
  if (rel === "") return true;
  const [first = "", second, ...more] = rel.split("/");
  if (!canName(first, "sources")) return false;
  return !(second === "_drop" && more.length > 0);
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

function checkGit(args: readonly string[], context: BashContext): BashDecision {
  let ctx = context;
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i] as string;
    // `git -C dir rm x` takes x from dir: paths are resolved where Git resolves them.
    if (arg === "-C" && args[i + 1] !== undefined) ctx = { ...ctx, cwd: absolute(args[i + 1] as string, ctx.cwd) };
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

/** `find` actions that delete or write: `-delete`, `-exec rm {} ;` and the like, and `-fprint file`. */
function checkFind(args: readonly string[], ctx: BashContext, depth: number): BashDecision {
  const start = args.findIndex((a) => a.startsWith("-") || a === "(" || a === "!");
  const roots = (start === -1 ? args : args.slice(0, start)).filter((a) => a !== "");
  const paths = roots.length > 0 ? roots : ["."];
  const expression = start === -1 ? [] : args.slice(start);
  const immutable = "Committed files under sources/ are immutable. Only sources/_drop/ may change.";
  for (let i = 0; i < expression.length; i++) {
    const word = expression[i] as string;
    if (word === "-delete" && paths.some((p) => touchesSources(p, ctx))) return deny(immutable);
    if (["-fprint", "-fprint0", "-fprintf", "-fls"].includes(word) && touchesSources(expression[i + 1] ?? "", ctx))
      return deny(immutable);
    if (["-exec", "-execdir", "-ok", "-okdir"].includes(word)) {
      const end = expression.findIndex((w, j) => j > i && (w === ";" || w === "+"));
      const run = expression.slice(i + 1, end === -1 ? undefined : end);
      // The command runs once per found path: check it with each starting point in place of `{}`.
      for (const p of paths) {
        const words = run.map((w) => w.replaceAll("{}", p));
        const decision = checkCommand({ words: words.includes(p) ? words : [...words, p], writes: [] }, ctx, depth);
        if (decision.decision === "deny") return decision;
      }
      if (end !== -1) i = end;
    }
  }
  return { decision: "allow" };
}

function checkCommand(
  command: SimpleCommand,
  ctx: BashContext,
  depth: number,
  input: readonly string[] = [],
): BashDecision {
  for (const target of command.writes) {
    if (touchesSources(target, ctx))
      return deny("Committed files under sources/ are immutable: don't redirect output into them.");
  }
  const unwrapped = unwrap(command.words);
  if (unwrapped.script !== undefined)
    return depth < 3 ? analyzeBash(unwrapped.script, ctx, depth + 1) : { decision: "allow" };
  // `… | xargs rm`: the paths come from the command before; check them as if they were written out.
  const words = unwrapped.xargs && unwrapped.words.length > 0 ? [...unwrapped.words, ...input] : unwrapped.words;
  const lares = checkLares(words);
  if (lares.decision === "deny") return lares;
  const name = commandName(words[0] ?? "");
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
    case "find":
      return checkFind(args, ctx, depth);
    case "dd":
      return args.some((a) => a.startsWith("of=") && touchesSources(a.slice(3), ctx))
        ? deny(immutable)
        : { decision: "allow" };
    case "rsync": {
      // The destination is overwritten; with --remove-source-files or --delete the other paths lose files too.
      const removes = args.some((a) => a === "--remove-source-files" || a.startsWith("--delete"));
      const last = operands[operands.length - 1];
      return (operands.length > 1 && last !== undefined && touchesSources(last, ctx)) ||
        (removes && operands.some((a) => touchesSources(a, ctx)))
        ? deny(immutable)
        : { decision: "allow" };
    }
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
  // `cd sources && rm a.csv`: later commands may run in a folder a `cd` named. A `cd` can fail, so every command is
  // checked from every folder it may run in.
  let folders = [ctx.cwd];
  let previous: SimpleCommand | undefined;
  for (const simple of commands) {
    const input = simple.piped === true && previous !== undefined ? operandsOf(previous) : [];
    for (const cwd of folders) {
      const decision = checkCommand(simple, { ...ctx, cwd }, depth, input);
      if (decision.decision === "deny") return decision;
    }
    const words = unwrap(simple.words).words;
    const verb = commandName(words[0] ?? "");
    if (verb === "cd" || verb === "pushd") {
      const target = words.slice(1).find((w) => !w.startsWith("-"));
      // `cd`, `cd -`, `cd ~…` and `cd $X` go where this parser can't follow: best effort, as everywhere here.
      if (target !== undefined && !/^[~$]/.test(target))
        folders = [...new Set([...folders, ...folders.map((f) => absolute(target, f))])];
    }
    previous = simple;
  }
  return { decision: "allow" };
}

/** The path-like words of a command whose output is piped on (`find sources -name x | xargs rm`). */
function operandsOf(command: SimpleCommand): string[] {
  return unwrap(command.words)
    .words.slice(1)
    .filter((w) => !w.startsWith("-"));
}
