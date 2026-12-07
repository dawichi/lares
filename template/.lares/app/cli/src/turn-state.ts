/**
 * Per-turn hook state in `.lares/state/turn.json` (never committed: the folder ignores itself).
 * `paths` are the vault-relative paths written by the agent since the last successful auto-commit;
 * `retries` counts failed commit attempts in the current turn (ADR 0017: at most 2 retries).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STATE_DIR = ".lares/state";

export interface TurnState {
  readonly paths: readonly string[];
  readonly retries: number;
}

const EMPTY: TurnState = { paths: [], retries: 0 };

export function readTurnState(vault: string): TurnState {
  const file = join(vault, STATE_DIR, "turn.json");
  if (!existsSync(file)) return EMPTY;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<TurnState>;
    return {
      paths: Array.isArray(parsed.paths) ? parsed.paths.filter((p): p is string => typeof p === "string") : [],
      retries: typeof parsed.retries === "number" ? parsed.retries : 0,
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
  writeFileSync(tmp, `${JSON.stringify({ paths: [...new Set(state.paths)].sort(), retries: state.retries })}\n`);
  renameSync(tmp, join(dir, "turn.json"));
}
