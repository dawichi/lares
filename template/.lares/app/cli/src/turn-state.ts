/**
 * Per-session hook state (never committed: `.lares/state/` ignores itself).
 *
 * Each agent session has its own file, `.lares/state/sessions/<key>.json`, so concurrent agents never see or
 * commit each other's paths. `paths` are the vault-relative paths the session wrote since its last successful
 * auto-commit; `retries` counts failed commit attempts in the session's current turn (ADR 0017: at most 2).
 * Writes with no session (`lares import` or `lares record` outside an agent, hooks fed no session id) go to the
 * shared `.lares/state/turn.json`, which only a sessionless turn-end commits.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const STATE_DIR = ".lares/state";
export const SESSIONS_DIR = `${STATE_DIR}/sessions`;

/** A session that has not touched its state for this long is not considered active. */
export const SESSION_ACTIVE_MS = 24 * 60 * 60 * 1000;

/** A `lares import` since the last commit, for its `Lares-Import:` trailer (spec/finance-ledger.md). */
export interface RecordedImport {
  readonly mapping: string;
  /** SHA-256 of the source file. */
  readonly sha256: string;
}

export interface TurnState {
  readonly paths: readonly string[];
  readonly retries: number;
  readonly imports?: readonly RecordedImport[];
  /**
   * What the agent left at each recorded path when it last wrote it (`fingerprint`). Turn-end commits a path only
   * while it is still exactly that, so an edit by the owner after the agent's write is never committed as the
   * agent's.
   */
  readonly written?: Readonly<Record<string, string>>;
  /** Milliseconds since the epoch of the session's last hook activity (a session idle for a day is inactive). */
  readonly seen?: number;
  /**
   * Paths that already had uncommitted changes (modified, staged or untracked) when the agent was about to write them
   * and had nothing pending there: those changes are the owner's, so turn-end never commits the path as the agent's
   * (ADR 0017). Recorded by `pre-write` and `lares import` before they write.
   */
  readonly before?: readonly string[];
}

const EMPTY: TurnState = { paths: [], retries: 0 };

const isImport = (v: unknown): v is RecordedImport =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as RecordedImport).mapping === "string" &&
  /^[0-9a-f]{64}$/.test(String((v as RecordedImport).sha256));

function stringMap(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"));
}

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * The file-name-safe key of a session id, or undefined for none. An id made only of safe characters is its own key
 * (so a key is also a valid id); anything else (path separators, `..`, odd Unicode, a very long id) becomes `h-` plus
 * a SHA-256 prefix, so an id from an agent can never escape the sessions folder or collide by truncation.
 */
export function sessionKey(id: string | undefined): string | undefined {
  if (id === undefined || id.trim() === "") return undefined;
  if (SAFE_KEY.test(id) && !id.includes("..")) return id;
  return `h-${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
}

function stateFile(vault: string, session: string | undefined): string {
  const key = sessionKey(session);
  return key === undefined ? join(vault, STATE_DIR, "turn.json") : join(vault, SESSIONS_DIR, `${key}.json`);
}

function parseState(file: string): TurnState {
  if (!existsSync(file)) return EMPTY;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<TurnState>;
    return {
      paths: Array.isArray(parsed.paths) ? parsed.paths.filter((p): p is string => typeof p === "string") : [],
      retries: typeof parsed.retries === "number" ? parsed.retries : 0,
      imports: Array.isArray(parsed.imports) ? parsed.imports.filter(isImport) : [],
      written: stringMap(parsed.written),
      ...(typeof parsed.seen === "number" ? { seen: parsed.seen } : {}),
      ...(Array.isArray(parsed.before)
        ? { before: parsed.before.filter((p): p is string => typeof p === "string") }
        : {}),
    };
  } catch {
    return EMPTY;
  }
}

/** The state of one session, or of the shared sessionless bucket when `session` is undefined. */
export function readTurnState(vault: string, session?: string): TurnState {
  return parseState(stateFile(vault, session));
}

export interface SessionState {
  readonly key: string;
  readonly state: TurnState;
}

/** Every session with a state file, by key. */
export function listSessions(vault: string): SessionState[] {
  const dir = join(vault, SESSIONS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .filter((key) => SAFE_KEY.test(key))
    .sort()
    .map((key) => ({ key, state: parseState(join(dir, `${key}.json`)) }));
}

/** Whether a session's last activity is recent enough that it may still hold paths no one else should commit. */
export function isActive(state: TurnState, now: number): boolean {
  return state.seen !== undefined && now - state.seen < SESSION_ACTIVE_MS;
}

/**
 * The session a command run outside the hooks (`lares record`, `lares import --write`) belongs to: the explicit id
 * (`--session`), then `LARES_SESSION`; otherwise the only active session of the vault. No active session means the
 * shared sessionless bucket; several mean the caller must say which, because guessing would hand one agent's files to
 * another.
 */
export function resolveSession(
  vault: string,
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  now: number,
): { readonly session: string | undefined } | { readonly error: string } {
  const named = explicit ?? env["LARES_SESSION"];
  if (named !== undefined && named.trim() !== "") return { session: sessionKey(named) };
  const active = listSessions(vault).filter((s) => isActive(s.state, now));
  if (active.length === 0) return { session: undefined };
  if (active.length === 1) return { session: (active[0] as SessionState).key };
  return {
    error: `Several agent sessions are active in this vault (${active.map((s) => s.key).join(", ")}). Pass --session <id> (the session start message gives yours), so these files are committed by the right session.`,
  };
}

/**
 * What is at `path` in the working tree, as a short string: the SHA-256 of a file's bytes, of a symlink's target,
 * or "deleted". The file system resolves the name (macOS accepts either Unicode form); names are never compared.
 */
export function fingerprint(vault: string, path: string): string {
  const full = join(vault, path);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(full);
  } catch {
    return "deleted";
  }
  const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
  if (stat.isSymbolicLink()) return `link:${hash(readlinkSync(full))}`;
  if (stat.isFile()) return `file:${hash(readFileSync(full))}`;
  return "other";
}

/** The same path under either Unicode form (macOS reports one file both ways) compares equal. */
export const samePath = (a: string, b: string): boolean => a === b || a.normalize("NFC") === b.normalize("NFC");

/** The state with `paths` recorded as written by the agent now (an agent write replaces an earlier fingerprint). */
export function recordWrites(vault: string, state: TurnState, paths: readonly string[]): TurnState {
  const written = { ...(state.written ?? {}) };
  for (const p of paths) written[p] = fingerprint(vault, p);
  return { ...state, paths: [...state.paths, ...paths], written };
}

export function writeTurnState(vault: string, state: TurnState, session?: string): void {
  const dir = join(vault, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "# Hook state: never committed.\n*\n");
  const file = stateFile(vault, session);
  mkdirSync(join(file, ".."), { recursive: true });
  // A random suffix: two writers in one process (or two sessions' files) never share a temporary name.
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const imports = state.imports ?? [];
  const written = state.written ?? {};
  const before = [...new Set(state.before ?? [])].sort();
  try {
    writeFileSync(
      tmp,
      `${JSON.stringify({
        paths: [...new Set(state.paths)].sort(),
        retries: state.retries,
        ...(imports.length > 0 ? { imports } : {}),
        ...(Object.keys(written).length > 0 ? { written } : {}),
        ...(state.seen !== undefined ? { seen: state.seen } : {}),
        ...(before.length > 0 ? { before } : {}),
      })}\n`,
    );
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * The state with each of `paths` marked (or unmarked) as carrying the owner's uncommitted changes, from what Git
 * reports before the agent writes them (`dirty`; null when Git could not be read, which marks every path). A path the
 * session already has pending is left as it is: its uncommitted change is the agent's own earlier write.
 */
export function markBefore(state: TurnState, paths: readonly string[], dirty: ReadonlySet<string> | null): TurnState {
  let before = [...(state.before ?? [])];
  for (const p of paths) {
    if (state.paths.some((q) => samePath(p, q))) continue;
    const marked = before.some((q) => samePath(p, q));
    const changed = dirty === null || dirty.has(p);
    if (changed && !marked) before.push(p);
    else if (!changed && marked) before = before.filter((q) => !samePath(p, q));
  }
  return { ...state, before: [...new Set(before)].sort() };
}
