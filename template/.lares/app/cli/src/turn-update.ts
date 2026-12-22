/**
 * Locked read-modify-write of a session's turn state. Hooks of one session can run in parallel (parallel tool
 * calls, subagents), and `lares import` or `lares record` can run beside them, so every change to a state file
 * goes through here: the update function sees the file as it is once the lock is held.
 */
import { readTurnState, sessionKey, type TurnState, writeTurnState } from "./turn-state.ts";
import { withVaultLock } from "./vault-lock.ts";

export type Clock = () => number;

/**
 * Applies `update` to the state of `session` (undefined: the sessionless bucket) and stamps its last activity.
 * `touch: false` keeps the stamp as it was: settling an idle session's paths must not make that session active again.
 */
export async function updateTurnState(
  vault: string,
  session: string | undefined,
  update: (state: TurnState) => TurnState,
  now: Clock = Date.now,
  options: { readonly touch?: boolean } = {},
): Promise<TurnState> {
  const key = sessionKey(session);
  return withVaultLock(
    vault,
    `turn-${key ?? "shared"}`,
    async () => {
      const updated = update(readTurnState(vault, key));
      const next: TurnState = options.touch === false ? updated : { ...updated, seen: now() };
      writeTurnState(vault, next, key);
      return next;
    },
    { timeoutMs: 30_000 },
  );
}
