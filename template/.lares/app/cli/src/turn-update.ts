/**
 * Locked read-modify-write of a session's turn state. Hooks of one session can run in parallel (parallel tool
 * calls, subagents), and `lares import` or `lares record` can run beside them, so every change to a state file
 * goes through here: the update function sees the file as it is once the lock is held.
 */
import { readTurnState, sessionKey, type TurnState, writeTurnState } from "./turn-state.ts";
import { withVaultLock } from "./vault-lock.ts";

export type Clock = () => number;

/** Applies `update` to the state of `session` (undefined: the sessionless bucket) and stamps its last activity. */
export async function updateTurnState(
  vault: string,
  session: string | undefined,
  update: (state: TurnState) => TurnState,
  now: Clock = Date.now,
): Promise<TurnState> {
  const key = sessionKey(session);
  return withVaultLock(
    vault,
    `turn-${key ?? "shared"}`,
    async () => {
      const next: TurnState = { ...update(readTurnState(vault, key)), seen: now() };
      writeTurnState(vault, next, key);
      return next;
    },
    { timeoutMs: 30_000 },
  );
}
