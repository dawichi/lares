/**
 * An interrupted test restore (LARES-032): the signal reaches `lares backup` only (the scheduler or `kill` stopping
 * the job), while Restic keeps writing the decrypted copy. The folder may be removed only once that Restic process
 * is gone, or it would be written again after the removal. Restic is faked by a disposable child process that
 * writes into the folder over and over; no real Restic, data, credential store or scheduler is used.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import {
  guardRestoreFolder,
  processAlive,
  RESTORE_MARKER,
  type RestoreGuard,
  removeRestoreFolder,
} from "../src/backup.ts";
import { ChildControl, runProcess } from "../src/process.ts";

const CLI = join(import.meta.dir, "..");
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function scratch(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lares-interrupt-test-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A folder as verifySnapshot makes it: private, with the marker and a restored copy. */
function restoreFolder(parent: string, name = "lares-restore-AAAAAA"): string {
  const dir = join(parent, name);
  mkdirSync(join(dir, "restore/notes"), { recursive: true });
  chmodSync(dir, 0o700);
  writeFileSync(
    join(dir, RESTORE_MARKER),
    JSON.stringify({ pid: process.pid, host: hostname(), vault: "/vaults/test", created: "2026-12-01T10:00:00.000Z" }),
  );
  writeFileSync(join(dir, "restore/notes/a.md"), "# A decrypted copy\n");
  return dir;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The fake Restic: writes the decrypted file again every few milliseconds, recreating its folders, until it ends.
 * A stubborn one ignores SIGINT, SIGTERM and SIGHUP, so only SIGKILL stops it.
 */
const fakeRestic = (stubborn: boolean) => `
  const { mkdirSync, writeFileSync } = require("node:fs");
  const into = process.env.LARES_TEST_RESTORE_INTO;
  writeFileSync(process.env.LARES_TEST_PID_FILE, String(process.pid));
  ${stubborn ? `for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => {});` : ""}
  setInterval(() => {
    try {
      mkdirSync(into + "/notes", { recursive: true });
      writeFileSync(into + "/notes/a.md", "# A decrypted copy\\n");
    } catch {}
  }, 5);
`;

/** `lares backup`'s side, as verifySnapshot runs it: guard, then the restore through runProcess with the control. */
const parentScript = (dir: string, pidFile: string, stubborn: boolean) => `
  const { existsSync, rmSync } = require("node:fs");
  const { guardRestoreFolder } = await import(${JSON.stringify(join(CLI, "src/backup.ts"))});
  const { runProcess } = await import(${JSON.stringify(join(CLI, "src/process.ts"))});
  const dir = ${JSON.stringify(dir)};
  const guard = guardRestoreFolder(dir, { graceMs: 300, killMs: 3000 });
  rmSync(dir + "/restore/notes/a.md");
  const restore = runProcess([process.execPath, "-e", ${JSON.stringify(fakeRestic(stubborn))}], {
    cwd: ${JSON.stringify(CLI)},
    env: { LARES_TEST_RESTORE_INTO: dir + "/restore", LARES_TEST_PID_FILE: ${JSON.stringify(pidFile)} },
    timeoutMs: 120000,
    control: guard.control,
  });
  const timer = setInterval(() => {
    // Ready once the fake Restic has written the copy again (the test's own copy was removed first).
    if (existsSync(dir + "/restore/notes/a.md") && existsSync(${JSON.stringify(pidFile)})) {
      clearInterval(timer);
      console.log("ready");
    }
  }, 10);
  await restore;
  if (guard.interrupted) await new Promise(() => {});
`;

describe("an interruption that reaches only lares backup", () => {
  for (const stubborn of [false, true]) {
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
      test(`${signal}, Restic ${stubborn ? "ignoring it (needs SIGKILL)" : "ending on it"}: no orphan, no plaintext written again`, async () => {
        const parent = scratch();
        const dir = restoreFolder(parent);
        const outside = join(parent, "unrelated.txt");
        writeFileSync(outside, "keep");
        const pidFile = join(parent, "restic.pid");
        const child = Bun.spawn([process.execPath, "-e", parentScript(dir, pidFile, stubborn)], {
          cwd: CLI,
          stdout: "pipe",
          stderr: "pipe",
        });
        // Even when an expectation fails, no process of this test outlives it (before the folder is removed).
        let resticPid = 0;
        cleanups.unshift(() => {
          for (const pid of [child.pid, resticPid]) {
            try {
              if (pid > 0) process.kill(pid, "SIGKILL");
            } catch {
              // already gone
            }
          }
        });
        const reader = child.stdout.getReader();
        let text = "";
        while (!text.includes("\n")) {
          const chunk = await reader.read();
          if (chunk.done) break;
          text += new TextDecoder().decode(chunk.value);
        }
        expect(text).toContain("ready");
        resticPid = Number(readFileSync(pidFile, "utf8"));
        expect(processAlive(resticPid)).toBe(true);
        await sleep(50); // the fake Restic is writing
        expect(existsSync(join(dir, "restore/notes/a.md"))).toBe(true);

        child.kill(signal); // the parent only: the fake Restic gets nothing from the test
        await child.exited;
        expect(child.signalCode).toBe(signal); // still ends by the signal it got
        expect(processAlive(resticPid)).toBe(false); // no orphan left writing
        expect(existsSync(dir)).toBe(false);
        await sleep(200); // anything still running would have recreated it by now
        expect(existsSync(dir)).toBe(false);
        expect(readFileSync(outside, "utf8")).toBe("keep");
        expect(existsSync(parent)).toBe(true);
      }, 20_000);
    }
  }
});

describe("the guard's cleanup", () => {
  /** A guard whose raise and warnings are recorded, so the test process is not signalled. */
  function recorded(dir: string, options: { graceMs?: number; killMs?: number } = {}) {
    const raised: string[] = [];
    const warnings: string[] = [];
    const guard: RestoreGuard = guardRestoreFolder(dir, {
      graceMs: options.graceMs ?? 20,
      killMs: options.killMs ?? 20,
      raise: (signal) => raised.push(signal),
      warn: (message) => warnings.push(message),
    });
    return { guard, raised, warnings };
  }

  test("a Restic process that may still run keeps the folder and its marker, warns, and the signal still ends the process", async () => {
    const dir = restoreFolder(scratch());
    const before = process.listenerCount("SIGTERM");
    const { guard, raised, warnings } = recorded(dir);
    const kills: string[] = [];
    // A process that does not end, even on SIGKILL (stuck in the kernel, or not ours to signal).
    guard.control.attach({ pid: 999_999, kill: (s) => kills.push(s), exited: new Promise(() => undefined) });
    expect(await guard.interrupt("SIGTERM")).toBe("kept");
    expect(kills).toEqual(["SIGTERM", "SIGKILL"]);
    expect(existsSync(join(dir, RESTORE_MARKER))).toBe(true);
    expect(existsSync(join(dir, "restore/notes/a.md"))).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(dir);
    expect(warnings[0]).toContain("did not end after SIGKILL");
    expect(raised).toEqual(["SIGTERM"]);
    expect(process.listenerCount("SIGTERM")).toBe(before);
    expect(guard.finish()).toBe(false); // the interruption owns the folder now
    expect(existsSync(dir)).toBe(true);
  });

  test("a Restic process that ends on the forwarded signal is awaited, then the folder goes", async () => {
    const dir = restoreFolder(scratch());
    const { guard, raised, warnings } = recorded(dir, { graceMs: 2000 });
    let end: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      end = resolve;
    });
    const kills: string[] = [];
    guard.control.attach({
      pid: 999_998,
      kill: (s) => {
        kills.push(s);
        // Ends a little later, as Restic does after cleaning up: the folder must still be there meanwhile.
        setTimeout(() => {
          expect(existsSync(join(dir, RESTORE_MARKER))).toBe(true);
          end();
        }, 30);
      },
      exited,
    });
    expect(await guard.interrupt("SIGINT")).toBe("removed");
    expect(kills).toEqual(["SIGINT"]);
    expect(existsSync(dir)).toBe(false);
    expect(warnings).toEqual([]);
    expect(raised).toEqual(["SIGINT"]);
  });

  test("a second signal joins the first cleanup: one stop, one raise", async () => {
    const dir = restoreFolder(scratch());
    const { guard, raised } = recorded(dir);
    const first = guard.interrupt("SIGTERM");
    const second = guard.interrupt("SIGHUP");
    expect(second).toBe(first);
    expect(await first).toBe("removed");
    expect(raised).toEqual(["SIGTERM"]);
  });

  test("a folder that can't be removed whole loses its restored copy first and keeps its marker", async () => {
    const dir = restoreFolder(scratch());
    writeFileSync(join(dir, "unrelated.txt"), "not Lares's");
    expect(removeRestoreFolder(dir)).toBe(false);
    expect(existsSync(join(dir, "restore"))).toBe(false);
    expect(existsSync(join(dir, RESTORE_MARKER))).toBe(true);
    expect(existsSync(join(dir, "unrelated.txt"))).toBe(true);

    const { guard, raised, warnings } = recorded(dir);
    expect(await guard.interrupt("SIGTERM")).toBe("kept");
    expect(warnings[0]).toContain("could not be removed whole");
    expect(existsSync(join(dir, RESTORE_MARKER))).toBe(true);
    expect(raised).toEqual(["SIGTERM"]);
  });

  test("the normal end removes the folder and the handlers; no Restic is started once cancelled", async () => {
    const parent = scratch();
    const dir = restoreFolder(parent);
    const before = INTERRUPTS.map((s) => process.listenerCount(s));
    const { guard } = recorded(dir);
    expect(INTERRUPTS.map((s) => process.listenerCount(s))).toEqual(before.map((n) => n + 1));
    expect(guard.finish()).toBe(true);
    expect(existsSync(dir)).toBe(false);
    expect(INTERRUPTS.map((s) => process.listenerCount(s))).toEqual(before);

    const control = new ChildControl();
    expect(await control.stop("SIGTERM", 10, 10)).toBe("none");
    const flag = join(parent, "started");
    expect(await runProcess(["sh", "-c", `touch '${flag}'`], { control })).toBeNull();
    await sleep(50);
    expect(existsSync(flag)).toBe(false);
  });
});

const INTERRUPTS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
