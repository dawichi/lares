/** The per-vault lock (`withVaultLock`): one holder at a time, never taken over, a clear way out. */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { VaultLockBusy, withVaultLock } from "../src/vault-lock.ts";

const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});
function vault(): string {
  const dir = mkdtempSync(join(tmpdir(), "lares-vault-lock-"));
  temps.push(dir);
  return dir;
}
const LOCK = ".lares/state/import.lock";
function deadLock(dir: string): string {
  mkdirSync(join(dir, ".lares/state"), { recursive: true });
  const dead = Bun.spawnSync(["true"]).pid;
  const text = `${dead}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`;
  writeFileSync(join(dir, LOCK), text);
  return text;
}

describe("withVaultLock", () => {
  test("runs one holder at a time and removes the lock afterwards", async () => {
    const dir = vault();
    const order: string[] = [];
    const task = (name: string) =>
      withVaultLock(dir, "import", async () => {
        order.push(`${name} in`);
        await Bun.sleep(20);
        order.push(`${name} out`);
      });
    await Promise.all([task("a"), task("b"), task("c")]);
    for (let i = 0; i < order.length; i += 2) expect(order[i + 1]).toBe(order[i]?.replace("in", "out"));
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });

  test("a lock left by a process that is gone stops every waiter at once and is never removed", async () => {
    const dir = vault();
    const text = deadLock(dir);
    let ran = 0;
    // Six waiters at the same moment (Codex's dead-PID probe): none may remove the lock or run.
    const runs = Array.from({ length: 6 }, () =>
      withVaultLock(
        dir,
        "import",
        async () => {
          ran++;
        },
        { timeoutMs: 1_000 },
      ).then(
        () => "ran",
        (e: Error) => e,
      ),
    );
    for (const result of await Promise.all(runs)) {
      expect(result).toBeInstanceOf(VaultLockBusy);
      expect(String(result)).toContain("stopped before finishing");
      expect(String(result)).toContain(`delete ${LOCK}`);
      expect(String(result)).toContain("git status");
    }
    expect(ran).toBe(0);
    expect(readFileSync(join(dir, LOCK), "utf8")).toBe(text);
  });

  test("a live holder is never taken over, however old its lock", async () => {
    const dir = vault();
    const file = join(dir, LOCK);
    const log: string[] = [];
    await withVaultLock(dir, "import", async () => {
      // Codex's probe: a laptop that slept for longer than any staleness window.
      const past = new Date(Date.now() - 24 * 60 * 60_000);
      utimesSync(file, past, past);
      const second = await withVaultLock(dir, "import", async () => log.push("entered"), { timeoutMs: 100 }).catch(
        (e: Error) => e,
      );
      expect(second).toBeInstanceOf(VaultLockBusy);
      expect(String(second)).toContain("Another lares command is still writing to this vault");
      expect(existsSync(file)).toBe(true);
      log.push("first finished");
    });
    expect(log).toEqual(["first finished"]);
    expect(existsSync(file)).toBe(false);
  });
});
