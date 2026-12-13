/** The per-vault lock (`withVaultLock`): one holder at a time, dead holders taken over, a clear timeout. */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { VaultLockTimeout, withVaultLock } from "../src/vault-lock.ts";

const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});
function vault(): string {
  const dir = mkdtempSync(join(tmpdir(), "lares-vault-lock-"));
  temps.push(dir);
  return dir;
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
    expect(existsSync(join(dir, ".lares/state/import.lock"))).toBe(false);
  });

  test("takes over a lock left by a process that is gone", async () => {
    const dir = vault();
    mkdirSync(join(dir, ".lares/state"), { recursive: true });
    const dead = Bun.spawnSync(["true"]).pid;
    writeFileSync(join(dir, ".lares/state/import.lock"), `${dead}\n${hostname()}\n`);
    expect(await withVaultLock(dir, "import", async () => "ran", { timeoutMs: 1_000 })).toBe("ran");
  });

  test("gives up with a clear message while a live process holds it", async () => {
    const dir = vault();
    mkdirSync(join(dir, ".lares/state"), { recursive: true });
    writeFileSync(join(dir, ".lares/state/import.lock"), `${process.pid}\n${hostname()}\n`);
    const run = withVaultLock(dir, "import", async () => "ran", { timeoutMs: 100 });
    await expect(run).rejects.toBeInstanceOf(VaultLockTimeout);
    await expect(run).rejects.toThrow("Another lares command is still writing to this vault");
  });
});
