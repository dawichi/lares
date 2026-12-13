/**
 * Per-turn hook state in `.lares/state/turn.json` (never committed: the folder ignores itself).
 * `paths` are the vault-relative paths written by the agent since the last successful auto-commit;
 * `retries` counts failed commit attempts in the current turn (ADR 0017: at most 2 retries).
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STATE_DIR = ".lares/state";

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

export function readTurnState(vault: string): TurnState {
  const file = join(vault, STATE_DIR, "turn.json");
  if (!existsSync(file)) return EMPTY;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<TurnState>;
    return {
      paths: Array.isArray(parsed.paths) ? parsed.paths.filter((p): p is string => typeof p === "string") : [],
      retries: typeof parsed.retries === "number" ? parsed.retries : 0,
      imports: Array.isArray(parsed.imports) ? parsed.imports.filter(isImport) : [],
      written: stringMap(parsed.written),
    };
  } catch {
    return EMPTY;
  }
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

/** The state with `paths` recorded as written by the agent now (an agent write replaces an earlier fingerprint). */
export function recordWrites(vault: string, state: TurnState, paths: readonly string[]): TurnState {
  const written = { ...(state.written ?? {}) };
  for (const p of paths) written[p] = fingerprint(vault, p);
  return { ...state, paths: [...state.paths, ...paths], written };
}

export function writeTurnState(vault: string, state: TurnState): void {
  const dir = join(vault, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "# Hook state: never committed.\n*\n");
  const tmp = join(dir, `turn.json.${process.pid}.tmp`);
  const imports = state.imports ?? [];
  const written = state.written ?? {};
  writeFileSync(
    tmp,
    `${JSON.stringify({ paths: [...new Set(state.paths)].sort(), retries: state.retries, ...(imports.length > 0 ? { imports } : {}), ...(Object.keys(written).length > 0 ? { written } : {}) })}\n`,
  );
  renameSync(tmp, join(dir, "turn.json"));
}
