/**
 * Per-turn hook state in `.lares/state/turn.json` (never committed: the folder ignores itself).
 * `paths` are the vault-relative paths written by the agent since the last successful auto-commit;
 * `retries` counts failed commit attempts in the current turn (ADR 0017: at most 2 retries).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
   * The index entry (`git ls-files -s -z` output) of each recorded path right after turn-end staged it. A blocked
   * commit leaves that staging in place; a path whose entry Git still reports unchanged is the agent's, any
   * other staged change is the owner's.
   */
  readonly staged?: Readonly<Record<string, string>>;
}

const EMPTY: TurnState = { paths: [], retries: 0 };

const isImport = (v: unknown): v is RecordedImport =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as RecordedImport).mapping === "string" &&
  /^[0-9a-f]{64}$/.test(String((v as RecordedImport).sha256));

function stagedEntries(value: unknown): Record<string, string> {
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
      staged: stagedEntries(parsed.staged),
    };
  } catch {
    return EMPTY;
  }
}

export function writeTurnState(vault: string, state: TurnState): void {
  const dir = join(vault, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "# Hook state: never committed.\n*\n");
  const tmp = join(dir, `turn.json.${process.pid}.tmp`);
  const imports = state.imports ?? [];
  const staged = state.staged ?? {};
  writeFileSync(
    tmp,
    `${JSON.stringify({ paths: [...new Set(state.paths)].sort(), retries: state.retries, ...(imports.length > 0 ? { imports } : {}), ...(Object.keys(staged).length > 0 ? { staged } : {}) })}\n`,
  );
  renameSync(tmp, join(dir, "turn.json"));
}
