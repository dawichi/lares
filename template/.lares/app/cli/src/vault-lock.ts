/**
 * A per-vault lock for read-modify-write commands (`lares import --write`), so two runs at the same time
 * can't both read the old file and each replace it with only their own rows.
 *
 * The lock is a file in `.lares/state/` (never committed) created with `wx`, so only one process holds it.
 * It records the holder's PID, host and start time. Only its holder removes it: a lock is never taken over,
 * however old (a laptop that sleeps keeps a live holder for hours). A lock whose holder is gone stops the
 * command at once with what to check and what to remove; a live holder is waited for up to `timeoutMs`.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { STATE_DIR } from "./turn-state.ts";

export interface VaultLockOptions {
  readonly timeoutMs?: number;
  readonly pollMs?: number;
}

/** Who holds a lock that could not be taken, for callers that word their own message. */
export interface LockBusyDetail {
  /** The lock file, relative to the vault (`.lares/state/<name>.lock`). */
  readonly lock: string;
  /** True when the holder ran on this computer and is gone: the lock was left behind, not waited on. */
  readonly stale: boolean;
  readonly pid?: number;
  readonly host?: string;
  readonly since?: string;
}

/** The lock could not be taken: the message says why and what the owner can do. */
export class VaultLockBusy extends Error {
  constructor(
    message: string,
    readonly detail?: LockBusyDetail,
  ) {
    super(message);
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

interface Holder {
  readonly pid: number;
  readonly host: string;
  readonly since: string;
}

function readHolder(file: string): Holder | null {
  try {
    const [pid, host, since] = readFileSync(file, "utf8").split("\n");
    const n = Number(pid);
    return Number.isInteger(n) && n > 0 ? { pid: n, host: host ?? "", since: since ?? "" } : null;
  } catch {
    return null; // removed meanwhile, or not written yet
  }
}

function describe(holder: Holder | null): string {
  if (holder === null) return "";
  return ` (process ${holder.pid} on ${holder.host || "an unknown computer"}${holder.since ? `, since ${holder.since}` : ""})`;
}

function detailOf(lock: string, holder: Holder | null, stale: boolean): LockBusyDetail {
  return {
    lock,
    stale,
    ...(holder === null ? {} : { pid: holder.pid, host: holder.host, since: holder.since }),
  };
}

/**
 * The vault's `name` lock when it was left behind by a command that stopped on this computer (its holder is gone),
 * else null. Read-only: Lares never removes a lock it does not hold.
 */
export function leftLock(vault: string, name: string): LockBusyDetail | null {
  const holder = readHolder(join(vault, STATE_DIR, `${name}.lock`));
  if (holder === null || holder.host !== hostname() || alive(holder.pid)) return null;
  return detailOf(`${STATE_DIR}/${name}.lock`, holder, true);
}

/** Runs `fn` while holding the vault's `name` lock. Throws `VaultLockBusy` when it can't be taken. */
export async function withVaultLock<T>(
  vault: string,
  name: string,
  fn: () => Promise<T>,
  options: VaultLockOptions = {},
): Promise<T> {
  const { timeoutMs = 60_000, pollMs = 25 } = options;
  const dir = join(vault, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  try {
    writeFileSync(ignore, "# Hook state: never committed.\n*\n", { flag: "wx" });
  } catch {
    // already there
  }
  const lock = `${STATE_DIR}/${name}.lock`;
  const file = join(dir, `${name}.lock`);
  const recovery = `Check that no lares command is running for this vault (another terminal, an agent, the scheduler), then check \`git status\` and \`lares doctor\` before you delete ${lock} and retry.`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      writeFileSync(file, `${process.pid}\n${hostname()}\n${new Date().toISOString()}\n`, { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = readHolder(file);
      if (holder !== null && holder.host === hostname() && !alive(holder.pid)) {
        throw new VaultLockBusy(
          `A lares command that stopped before finishing left ${lock}${describe(holder)}. Nothing was written. ${recovery}`,
          detailOf(lock, holder, true),
        );
      }
      if (Date.now() > deadline) {
        throw new VaultLockBusy(
          `Another lares command is still writing to this vault${describe(holder)}: ${lock} is held. Wait for it to finish, then retry. If that command is gone (for example a closed terminal), ${recovery.charAt(0).toLowerCase()}${recovery.slice(1)}`,
          detailOf(lock, holder, false),
        );
      }
      await Bun.sleep(pollMs + Math.floor(Math.random() * pollMs));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(file, { force: true });
  }
}
