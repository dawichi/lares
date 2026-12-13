/**
 * A per-vault lock for read-modify-write commands (`lares import --write`), so two runs at the same time
 * can't both read the old file and each replace it with only their own rows.
 *
 * The lock is a file in `.lares/state/` (never committed) created with `wx`, so only one process holds it.
 * It records the holder's PID and host. A lock left by a process that is gone (same host, PID not running)
 * or older than `staleMs` is taken over. Waiting gives up after `timeoutMs` with a clear message.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { STATE_DIR } from "./turn-state.ts";

export interface VaultLockOptions {
  readonly timeoutMs?: number;
  readonly staleMs?: number;
  readonly pollMs?: number;
}

export class VaultLockTimeout extends Error {}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isStale(file: string, staleMs: number): boolean {
  try {
    if (Date.now() - statSync(file).mtimeMs > staleMs) return true;
    const [pid, host] = readFileSync(file, "utf8").split("\n");
    const n = Number(pid);
    return host === hostname() && Number.isInteger(n) && n > 0 && !alive(n);
  } catch {
    return false; // removed meanwhile, or unreadable: try again
  }
}

/** Runs `fn` while holding the vault's `name` lock. */
export async function withVaultLock<T>(
  vault: string,
  name: string,
  fn: () => Promise<T>,
  options: VaultLockOptions = {},
): Promise<T> {
  const { timeoutMs = 60_000, staleMs = 10 * 60_000, pollMs = 25 } = options;
  const dir = join(vault, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  try {
    writeFileSync(ignore, "# Hook state: never committed.\n*\n", { flag: "wx" });
  } catch {
    // already there
  }
  const file = join(dir, `${name}.lock`);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      writeFileSync(file, `${process.pid}\n${hostname()}\n${new Date().toISOString()}\n`, { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (isStale(file, staleMs)) {
        rmSync(file, { force: true });
        continue;
      }
      if (Date.now() > deadline) {
        throw new VaultLockTimeout(
          `Another lares command is still writing to this vault (${STATE_DIR}/${name}.lock). Wait for it to finish, then retry.`,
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
