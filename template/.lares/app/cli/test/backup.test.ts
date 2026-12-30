import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  BACKUP_STATUS_PATH,
  credentialAccount,
  launchdDefinition,
  legacyCredentialAccount,
  MANIFEST_PATH,
  NO_BACKUP_PHRASE,
  parseBackupStatus,
  shortHash,
  systemdDefinition,
  taskSchedulerDefinition,
} from "@lares/core";
import {
  type BackupArgs,
  type BackupDeps,
  backup,
  normalizeRepository,
  parseRestoreMarker,
  RESTORE_MARKER,
  resticEnv,
  scheduleKey,
  sweepRestoreLeftovers,
  utf16le,
} from "../src/backup.ts";
import { notifyCommand } from "../src/backup-platform.ts";
import {
  credentialManagerStore,
  encodePowerShell,
  keychainStore,
  secretServiceStore,
  windowsReadScript,
  windowsWriteScript,
} from "../src/credentials.ts";
import { doctor } from "../src/doctor.ts";
import { sha256 } from "../src/lock.ts";
import { parseBackupArgs, run } from "../src/main.ts";
import type { Runner } from "../src/process.ts";
import { type Call, fakeRestic, fakeStore } from "./fake-backup.ts";
import { tempVault, write } from "./git-vault.ts";

const PASSWORD = "Throwaway-Test-Pass-7";
const DAY = 86_400_000;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function setup(options: { password?: string | null; platform?: BackupDeps["platform"]; typed?: string } = {}) {
  const vault = tempVault({ git: false });
  cleanups.push(vault.cleanup);
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "lares-backup-test-")));
  cleanups.push(() => rmSync(outside, { recursive: true, force: true }));
  write(vault.dir, "notes/a.md", "# A\n");
  write(vault.dir, ".git/HEAD", "ref: refs/heads/main\n");
  write(vault.dir, "derived/x.json", "{}");
  write(vault.dir, ".lares/state/turn.json", "{}");
  write(vault.dir, ".lares/app/node_modules/yaml/index.js", "x");
  let clock = Date.UTC(2026, 11, 7, 12);
  const store = fakeStore();
  const restic = fakeRestic(store);
  const notifications: string[] = [];
  const temps: string[] = [];
  const typed: string[] = [];
  const deps: BackupDeps = {
    run: restic.run,
    restic: "/opt/restic/restic",
    store,
    notify: async (title, message) => {
      notifications.push(`${title}: ${message}`);
    },
    now: () => clock,
    makeTempDir: () => {
      const dir = mkdtempSync(join(outside, "restore-"));
      temps.push(dir);
      return dir;
    },
    env: {
      PATH: "/usr/bin",
      HOME: outside,
      RESTIC_PASSWORD: "leaked-from-another-setup",
      RESTIC_REPOSITORY: "/somewhere/else",
      RESTIC_PASSWORD_FILE: "/somewhere/pw",
      RESTIC_CACHE_DIR: join(outside, "cache"),
    },
    readPassword: async () => (options.password === undefined ? PASSWORD : options.password),
    confirmTyped: async (message, phrase) => {
      typed.push(message);
      return options.typed === phrase;
    },
    platform: options.platform ?? "linux",
    home: join(outside, "home"),
    pathDirs: ["/opt/bun/bin"],
  };
  const repo = join(outside, "repo");
  const cmd = (sub: string, extra: Partial<BackupArgs> = {}) => backup(vault.dir, { sub, ...extra }, deps, vault.dir);
  return {
    vault: vault.dir,
    outside,
    repo,
    deps,
    store,
    restic,
    notifications,
    temps,
    typed,
    cmd,
    advance: (ms: number) => {
      clock += ms;
    },
    status: () => parseBackupStatus(readFileSync(join(vault.dir, BACKUP_STATUS_PATH), "utf8")),
  };
}

/** The credential entry of a test vault's target (vault name "test"). */
const accountOf = (repository: string, target = "usb") => credentialAccount("test", target, repository, sha256);

/** The password must never appear in argv or in any environment value passed to a process. */
function expectNoPasswordLeak(calls: readonly Call[]) {
  for (const call of calls) {
    expect(call.cmd.join(" ")).not.toContain(PASSWORD);
    expect(Object.values(call.env ?? {}).join(" ")).not.toContain(PASSWORD);
    expect(Object.keys(call.env ?? {}).filter((k) => k.startsWith("RESTIC_") && k !== "RESTIC_CACHE_DIR")).toEqual(
      call.env?.["RESTIC_PASSWORD_COMMAND"] !== undefined ? ["RESTIC_PASSWORD_COMMAND"] : [],
    );
  }
}

describe("lares backup init", () => {
  test("creates the repository with the password on stdin, stores it, and records the target", async () => {
    const t = setup();
    const result = await t.cmd("init", { target: "usb", repository: t.repo });
    expect(result.code).toBe(0);
    expect(result.out).toContain('Created the "usb" backup target');
    expect(result.out).not.toContain(PASSWORD);
    expect(t.store.saved.get(accountOf(t.repo))).toBe(PASSWORD);
    expect(t.restic.repos.get(t.repo)?.password).toBe(PASSWORD);
    const manifest = readFileSync(join(t.vault, ".lares/manifest.yaml"), "utf8");
    expect(manifest).toContain(`repository: ${t.repo}`);
    expect(manifest).not.toContain(PASSWORD);
    // The probe and init get the password on stdin; the round trip uses the store's command.
    const verbs = t.restic.calls.map((c) => c.cmd.slice(3, 5).join(" "));
    expect(verbs).toEqual(["", "cat config", "init", "cat config"]);
    expect(t.restic.calls[1]?.stdin).toBe(PASSWORD);
    expect(t.restic.calls[3]?.env?.["RESTIC_PASSWORD_COMMAND"]).toBe(`fake-store ${accountOf(t.repo)}`);
    expectNoPasswordLeak(t.restic.calls);
  });

  test("connects an existing repository, and refuses a wrong password without storing it", async () => {
    const t = setup();
    t.restic.repos.set(t.repo, { id: "existing", password: PASSWORD, snapshots: [] });
    expect((await t.cmd("init", { target: "usb", repository: t.repo })).out).toContain("Connected");

    const u = setup({ password: "not-the-right-one" });
    u.restic.repos.set(u.repo, { id: "existing", password: PASSWORD, snapshots: [] });
    const refused = await u.cmd("init", { target: "usb", repository: u.repo });
    expect(refused.code).toBe(1);
    expect(u.store.saved.size).toBe(0);
    expect(readFileSync(join(u.vault, ".lares/manifest.yaml"), "utf8")).not.toContain("backup:");
  });

  test("refuses a short password for a new repository, a repository inside the vault, and duplicates", async () => {
    const t = setup({ password: "short" });
    expect((await t.cmd("init", { target: "usb", repository: t.repo })).code).toBe(2);
    expect(t.restic.repos.size).toBe(0);

    const u = setup();
    const inside = await u.cmd("init", { target: "usb", repository: join(u.vault, "backups") });
    expect(inside.out).toContain("can't be inside the vault");
    expect((await u.cmd("init", { target: "usb", repository: u.repo })).code).toBe(0);
    expect((await u.cmd("init", { target: "usb", repository: `${u.repo}2` })).out).toContain(`uses ${u.repo}, not`);
    expect((await u.cmd("init", { target: "Bad Name", repository: u.repo })).code).toBe(2);
  });

  test("Restic missing or too old stops before asking for a password", async () => {
    const t = setup();
    t.restic.version = "0.16.4";
    const old = await t.cmd("init", { target: "usb", repository: t.repo });
    expect(old.code).toBe(2);
    expect(old.out).toContain("too old");
    const none = await backup(
      t.vault,
      { sub: "init", target: "usb", repository: t.repo },
      { ...t.deps, restic: null },
      t.vault,
    );
    expect(none.out).toContain("Restic 0.20.0 or later is needed");
  });

  test("usage: bare `backup` is an error, --help is not, unknown options are refused", async () => {
    expect((await run(["backup"], "/nowhere", async () => "", {})).code).toBe(2);
    const help = await run(["backup", "--help"], "/nowhere", async () => "", {});
    expect(help.code).toBe(0);
    expect(help.out).toContain("lares backup <command>");
    expect((await run(["backup", "run", "--force"], "/nowhere", async () => "", {})).out).toContain("Unknown option");
  });

  test("a password is never accepted as an argument", () => {
    expect(parseBackupArgs(["init", "usb", "--password", "x"], "/v")).toHaveProperty("error");
    expect(parseBackupArgs(["init", "usb", "--password=x"], "/v")).toHaveProperty("error");
    expect(parseBackupArgs(["init", "usb", "--repository", "/r"], "/v")).toEqual({
      sub: "init",
      target: "usb",
      repository: "/r",
      vault: "/v",
    });
  });
});

describe("repositories, reconnection and credentials (B3, B4, S4)", () => {
  test("a new repository under an old target name starts unverified (status keyed by repository and ID)", async () => {
    const t = setup();
    const manifest = readFileSync(join(t.vault, MANIFEST_PATH), "utf8");
    await t.cmd("init", { target: "usb", repository: t.repo });
    expect((await t.cmd("run")).code).toBe(0);
    expect(t.status()?.targets["usb"]?.lastVerified).toBeDefined();
    // The owner removes the target and adds another repository under the same name.
    writeFileSync(join(t.vault, MANIFEST_PATH), manifest);
    expect((await t.cmd("init", { target: "usb", repository: `${t.repo}-b` })).code).toBe(0);
    const status = await t.cmd("status");
    expect(status.out).toContain("last backup: never   last verified restore: never");
    expect(status.out).toContain("backup.missing");
    // Even a hand-edited manifest pointing the old name at a new address doesn't inherit the old times.
    const doctorCodes = async () =>
      JSON.parse((await doctor({ vault: t.vault, json: true, only: "backup", wallClock: t.deps.now })).out).backup.map(
        (f: { code: string }) => f.code,
      );
    writeFileSync(
      join(t.vault, MANIFEST_PATH),
      readFileSync(join(t.vault, MANIFEST_PATH), "utf8").replace(`${t.repo}-b`, `${t.repo}-c`),
    );
    expect(await doctorCodes()).toEqual(["backup.missing"]);
  });

  test("a repository created again at the same address drops the old verification and maintenance", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    await t.cmd("run");
    t.restic.repos.set(t.repo, { id: "recreated", password: PASSWORD, snapshots: [] });
    t.advance(DAY);
    t.restic.calls.length = 0;
    expect((await t.cmd("run")).code).toBe(0);
    // Not a plain daily backup: maintenance and a test restore run again for the new repository.
    expect(t.restic.calls.map((c) => c.cmd[3] ?? c.cmd[1])).toEqual([
      "version",
      "cat",
      "backup",
      "forget",
      "check",
      "restore",
    ]);
    expect(t.status()?.targets["usb"]?.repositoryId).toBe("recreated");
  });

  test("init reconnects a target the restored manifest already lists, on a machine without its password", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    await t.cmd("run");
    const manifest = readFileSync(join(t.vault, MANIFEST_PATH), "utf8");
    t.store.saved.clear(); // a new machine: the credential store is empty
    expect((await t.cmd("run")).code).toBe(1);
    const other = await t.cmd("init", { target: "usb", repository: `${t.repo}-other` });
    expect(other.code).toBe(2);
    expect(other.out).toContain("without --repository");
    const again = await t.cmd("init", { target: "usb" });
    expect(again.code).toBe(0);
    expect(again.out).toContain('Reconnected the "usb" backup target');
    expect(readFileSync(join(t.vault, MANIFEST_PATH), "utf8")).toBe(manifest);
    expect(t.store.saved.get(accountOf(t.repo))).toBe(PASSWORD);
    expect(t.restic.repos.get(t.repo)?.snapshots).toHaveLength(1); // opened, not created again
    expect((await t.cmd("check")).code).toBe(0);
  });

  test("reconnecting never creates a repository, and a wrong password stores nothing", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    t.restic.repos.delete(t.repo);
    t.store.saved.clear();
    const missing = await t.cmd("init", { target: "usb" });
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("can't be reconnected");
    expect(t.restic.repos.size).toBe(0);
    t.restic.repos.set(t.repo, { id: "x", password: "another-password-1", snapshots: [] });
    expect((await t.cmd("init", { target: "usb" })).code).toBe(1);
    expect(t.store.saved.size).toBe(0);
  });

  test("a repository address with a password or token is refused before anything runs", async () => {
    const t = setup();
    const before = readFileSync(join(t.vault, MANIFEST_PATH), "utf8");
    for (const repository of [
      "rest:https://robin:fictional-token@example.invalid/repo",
      "sftp://robin:fictional-pass@host.example.invalid/backups",
    ]) {
      const refused = await t.cmd("init", { target: "cloud", repository });
      expect(refused.code).toBe(2);
      expect(refused.out).toContain("SSH keys");
      expect(refused.out).not.toContain("fictional-");
    }
    expect(readFileSync(join(t.vault, MANIFEST_PATH), "utf8")).toBe(before);
    expect(t.restic.calls).toEqual([]);
  });

  test("for a target already listed, an address with a token is refused without echoing it (LARES-072)", async () => {
    // Codex's same.ts: the mismatch message repeated the proposed address, token included.
    const t = setup();
    expect((await t.cmd("init", { target: "usb", repository: t.repo })).code).toBe(0);
    const refused = await t.cmd("init", {
      target: "usb",
      repository: "rest:https://robin:fictional-token@example.invalid/repo",
    });
    expect(refused.code).toBe(2);
    expect(refused.out).toContain("SSH keys");
    expect(refused.out).not.toContain("fictional-");
    const other = await t.cmd("init", { target: "usb", repository: "rest:https://example.invalid/other-repo" });
    expect(other.code).toBe(2);
    expect(other.out).toContain(`uses ${t.repo}, not the repository given`);
    expect(other.out).not.toContain("other-repo");
  });
});

describe("lares backup run and check", () => {
  test("first run: backup with excludes, prune, check and a verified test restore; the temp folder is removed", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    t.restic.calls.length = 0;
    const result = await t.cmd("run");
    expect(result.code).toBe(0);
    expect(result.out).toContain("test restore matches the vault (4 files)");
    expect(t.restic.calls.map((c) => c.cmd[3] ?? c.cmd[1])).toEqual([
      "version",
      "cat",
      "backup",
      "forget",
      "check",
      "restore",
    ]);
    const backupCall = t.restic.calls[2]?.cmd ?? [];
    expect(backupCall).toContain(join(t.vault, "derived"));
    expect(backupCall).toContain(join(t.vault, ".lares/state"));
    expect(backupCall).toContain("node_modules");
    expect(backupCall.at(-1)).toBe(".");
    expect(t.restic.calls[3]?.cmd).toEqual(
      expect.arrayContaining(["--keep-daily", "7", "--keep-weekly", "8", "--keep-monthly", "24", "--prune"]),
    );
    const snapshot = t.restic.repos.get(t.repo)?.snapshots[0];
    expect([...(snapshot?.files.keys() ?? [])].sort()).toEqual([
      ".git/HEAD",
      ".lares/manifest.yaml",
      ".lares/upstream.lock",
      "notes/a.md",
    ]);
    const status = t.status()?.targets["usb"];
    expect(status?.lastSuccess).toBeDefined();
    expect(status?.lastVerified).toBeDefined();
    expect(status?.lastMaintenance).toBeDefined();
    expect(t.temps.every((d) => !existsSync(d))).toBe(true);
    expectNoPasswordLeak(t.restic.calls);
  });

  test("later runs only back up until maintenance is due again", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    await t.cmd("run");
    t.advance(DAY);
    t.restic.calls.length = 0;
    await t.cmd("run");
    expect(t.restic.calls.map((c) => c.cmd[3] ?? c.cmd[1])).toEqual(["version", "cat", "backup"]);
    t.advance(31 * DAY);
    t.restic.calls.length = 0;
    await t.cmd("run");
    expect(t.restic.calls.map((c) => c.cmd[3] ?? c.cmd[1])).toEqual([
      "version",
      "cat",
      "backup",
      "forget",
      "check",
      "restore",
    ]);
  });

  test("a restore that differs from the vault fails verification, is recorded and notifies", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    t.restic.corrupt = "notes/a.md";
    t.restic.corruptTimes = 2;
    const result = await t.cmd("run", { notify: true });
    expect(result.code).toBe(1);
    expect(result.out).toContain("test restore failed: the restore differs from the vault: notes/a.md");
    const status = t.status()?.targets["usb"];
    expect(status?.lastVerified).toBeUndefined();
    expect(status?.lastError?.step).toBe("test restore");
    expect(t.notifications).toEqual(["Lares backup: Backup of test failed for usb. Run lares doctor."]);
    const report = await doctor({ vault: t.vault, json: true, only: "backup", wallClock: t.deps.now });
    const codes = JSON.parse(report.out).backup.map((f: { code: string }) => f.code);
    expect(codes).toEqual(["backup.unverified", "backup.failing"]);
    expect(report.code).toBe(1);
  });

  test("one bad comparison is retried with a fresh backup", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    t.restic.corrupt = "notes/a.md";
    t.restic.corruptTimes = 1;
    expect((await t.cmd("run")).code).toBe(0);
    expect(t.restic.repos.get(t.repo)?.snapshots.length).toBe(2);
  });

  /** Deps whose stat of the vault's notes/a.md first runs `change`, between the listing and the stat. */
  const changingUnderRead = (t: ReturnType<typeof setup>, change: (path: string) => void): BackupDeps => ({
    ...t.deps,
    lstat: (path) => {
      if (path === join(t.vault, "notes/a.md")) change(path);
      return lstatSync(path);
    },
  });
  const vanished = (path: string) => {
    throw Object.assign(new Error("gone"), { code: "ENOENT", path });
  };

  test("a file that vanishes while the vault is read makes the check read the whole tree again", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    let reads = 0;
    const deps = changingUnderRead(t, () => {
      if (++reads === 1) vanished("");
    });
    const result = await backup(t.vault, { sub: "check" }, deps, t.vault);
    expect(result.code).toBe(0);
    expect(result.out).toContain("test restore matches the vault");
    expect(reads).toBe(2); // read again, not compared without it
    expect(t.status()?.targets["usb"]?.lastVerified).toBeDefined();
  });

  test("a note renamed mid-read is not skipped: the new name is compared after a fresh backup", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    let renamed = false;
    const deps = changingUnderRead(t, (path) => {
      renameSync(path, join(t.vault, "notes/b.md"));
      renamed = true;
    });
    const result = await backup(t.vault, { sub: "check" }, deps, t.vault);
    expect(renamed).toBe(true);
    expect(result.code).toBe(0);
    expect(t.restic.repos.get(t.repo)?.snapshots).toHaveLength(2);
  });

  test("a tree that never reads whole is a recorded, notified failure, never a verification", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const result = await backup(t.vault, { sub: "run", notify: true }, changingUnderRead(t, vanished), t.vault);
    expect(result.code).toBe(1);
    expect(result.out).toContain("test restore failed: files kept changing while they were read");
    expect(result.out).toContain("notes/a.md");
    const status = t.status()?.targets["usb"];
    expect(status?.lastVerified).toBeUndefined();
    expect(status?.lastMaintenance).toBeUndefined();
    expect(status?.lastError?.step).toBe("test restore");
    expect(t.notifications).toHaveLength(1);
    for (const dir of t.temps) expect(existsSync(dir)).toBe(false);
  });

  /**
   * A check of a vault with notes/box/deep/q.md that runs `change` before the stat of each entry. A folder is
   * listed before its entries are stat'ed and before its subfolders are listed, so the moves below don't depend
   * on the order readdir returns.
   */
  async function checkWhileChanging(
    damage: "corrupt" | "missing" | null,
    change: (rel: string, vault: string) => void,
  ) {
    const t = setup();
    write(t.vault, "notes/box/deep/q.md", "# Q\n");
    await t.cmd("init", { target: "usb", repository: t.repo });
    const deps: BackupDeps = {
      ...t.deps,
      // A damaged backup of q.md, wherever it was when the snapshot was taken.
      run: async (cmd, options) => {
        const result = await t.restic.run(cmd, options);
        if (damage !== null && cmd.includes("restore")) {
          const into = cmd[cmd.indexOf("--target") + 1] as string;
          for (const path of new Bun.Glob("**/q.md").scanSync({ cwd: into, absolute: true })) {
            if (damage === "corrupt") writeFileSync(path, "damaged");
            else rmSync(path);
          }
        }
        return result;
      },
      lstat: (path) => {
        change(relative(t.vault, path).replaceAll("\\", "/"), t.vault);
        return lstatSync(path);
      },
    };
    const result = await backup(t.vault, { sub: "check" }, deps, t.vault);
    return { t, result, status: t.status()?.targets["usb"] };
  }

  // Each moves an always-present file from a folder not yet listed into one already listed.
  for (const [what, from, to] of [
    ["a file", "notes/box/deep/q.md", "notes/q.md"],
    ["its folder", "notes/box/deep", "notes/deep"],
  ] as const) {
    for (const damage of [null, "corrupt", "missing"] as const) {
      test(`${what} moved into a listed folder mid-read, ${damage ?? "intact"} restore: still compared`, async () => {
        let moved = false;
        const { result, status } = await checkWhileChanging(damage, (rel, vault) => {
          if (moved || rel !== "notes/box") return;
          moved = true;
          renameSync(join(vault, from), join(vault, to));
        });
        expect(moved).toBe(true);
        if (damage === null) {
          expect(result.code).toBe(0);
          expect(result.out).toContain("test restore matches the vault (5 files)");
          expect(status?.lastVerified).toBeDefined();
        } else {
          expect(result.code).toBe(1);
          expect(result.out).toContain("test restore failed: the restore differs from the vault");
          expect(result.out).toContain("q.md");
          expect(status?.lastVerified).toBeUndefined();
        }
      });
    }
  }

  test("a file that moves during every read is a failure, never a verification", async () => {
    let reads = 0;
    const { result, status } = await checkWhileChanging("corrupt", (rel, vault) => {
      const [down, up] = [join(vault, "notes/box/deep/q.md"), join(vault, "notes/q.md")];
      // Moved back before notes/ is listed again, and up once it already is.
      if (rel === "notes" && existsSync(up)) renameSync(up, down);
      if (rel === "notes/box") {
        reads++;
        renameSync(down, up);
      }
    });
    expect(result.code).toBe(1);
    expect(result.out).toContain("test restore failed: files kept changing while they were read");
    expect(result.out).toContain("notes/q.md");
    expect(reads).toBe(10); // 5 reads, then 5 more after the fresh backup
    expect(status?.lastVerified).toBeUndefined();
    expect(status?.lastError?.step).toBe("test restore");
  });

  test("a file deleted after it was read is read again, then is not a failure", async () => {
    let deleted = false;
    const { result, status } = await checkWhileChanging(null, (rel, vault) => {
      // notes/box/deep/q.md is read after notes/a.md's folder was listed; delete the already read a.md.
      if (deleted || rel !== "notes/box/deep/q.md") return;
      deleted = true;
      rmSync(join(vault, "notes/a.md"));
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain("test restore matches the vault (4 files)");
    expect(status?.lastVerified).toBeDefined();
  });

  test("changes in excluded folders during the read don't make it start again", async () => {
    let stats = 0;
    const seen: string[] = [];
    const { result } = await checkWhileChanging(null, (rel, vault) => {
      seen.push(rel);
      stats++;
      for (const folder of [".lares/state", "derived", "workspaces", "notes/node_modules"]) {
        write(vault, `${folder}/churn-${stats}.tmp`, "x");
      }
    });
    expect(result.code).toBe(0);
    expect(seen.filter((rel) => rel === "notes/box/deep/q.md")).toHaveLength(1);
  });

  test("another read error fails the verification at once, with its code", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const deps = changingUnderRead(t, (path) => {
      throw Object.assign(new Error("denied"), { code: "EACCES", path });
    });
    const result = await backup(t.vault, { sub: "check" }, deps, t.vault);
    expect(result.code).toBe(1);
    expect(result.out).toContain("couldn't read notes/a.md (EACCES). Nothing was verified.");
    expect(t.status()?.targets["usb"]?.lastVerified).toBeUndefined();
  });

  test("a locked repository says to wait and retry, and never removes the lock", async () => {
    for (const command of ["check", "backup", "cat"]) {
      const t = setup();
      await t.cmd("init", { target: "usb", repository: t.repo });
      t.restic.locked = command;
      const result = await t.cmd("check");
      expect(result.code).toBe(1);
      expect(result.out).toContain("repository is already locked");
      expect(result.out).toContain("wait for it to finish, then run this command again");
      expect(result.out).toContain("Don't remove the lock of a running process");
      expect(t.status()?.targets["usb"]?.lastError?.message).toContain("already locked");
      // Restic names the holder's process, computer and user; none of it is shown or kept.
      expect(`${result.out}\n${readFileSync(join(t.vault, BACKUP_STATUS_PATH), "utf8")}`).not.toMatch(
        /PID|robin|UID|GID|on host/,
      );
      expect(t.status()?.targets["usb"]?.lastVerified).toBeUndefined();
      expect(t.restic.calls.map((c) => c.cmd[3])).not.toContain("unlock");
    }
  });

  /** Runs `during` once, when the next `restic check` starts: another command finishing while this one runs. */
  const overlapping = (t: ReturnType<typeof setup>, during: () => Promise<void>): BackupDeps => {
    let done = false;
    return {
      ...t.deps,
      run: async (cmd, options) => {
        if (!done && cmd[3] === "check") {
          done = true;
          await during();
        }
        return t.restic.run(cmd, options);
      },
    };
  };

  test("a run that finishes last keeps an overlapping check's later error", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const deps = overlapping(t, async () => {
      t.advance(1000);
      t.restic.failBackup = "Fatal: disk full";
      expect((await t.cmd("check")).code).toBe(1);
      t.restic.failBackup = undefined;
    });
    expect((await backup(t.vault, { sub: "check" }, deps, t.vault)).code).toBe(0);
    const status = t.status()?.targets["usb"];
    expect(status?.lastError?.message).toContain("disk full");
    expect(status?.lastSuccess).toBeDefined();
    expect(status?.lastVerified).toBeDefined();
  });

  test("a run that fails last keeps an overlapping check's success", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const deps = overlapping(t, async () => {
      expect((await t.cmd("check")).code).toBe(0);
      t.advance(1000);
      t.restic.locked = "check";
    });
    expect((await backup(t.vault, { sub: "check" }, deps, t.vault)).code).toBe(1);
    const status = t.status()?.targets["usb"];
    expect(status?.lastVerified).toBeDefined();
    expect(status?.lastMaintenance).toBeUndefined();
    expect(status?.lastError?.step).toBe("restic check");
  });

  test("a status lock that is left behind is reported without identities and nothing is overwritten", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const before = readFileSync(join(t.vault, BACKUP_STATUS_PATH), "utf8");
    // A holder that is gone, on this computer: reported at once instead of waited for.
    write(t.vault, ".lares/state/backup-status.lock", `2147483646\n${hostname()}\n2026-12-07T12:00:00.000Z\n`);
    const result = await t.cmd("check", { notify: true });
    expect(result.code).toBe(1);
    expect(result.out).toContain("usb: the result was not recorded");
    expect(result.out).not.toContain(hostname());
    expect(result.out).not.toContain("2147483646");
    expect(readFileSync(join(t.vault, BACKUP_STATUS_PATH), "utf8")).toBe(before);
    expect(t.notifications).toHaveLength(1);
    expect(t.notifications[0]).not.toContain(hostname());
    expect(existsSync(join(t.vault, ".lares/state/backup-status.lock"))).toBe(true);
  });

  test("a failed backup is recorded, notifies, and keeps the last success", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    await t.cmd("run");
    const before = t.status()?.targets["usb"]?.lastSuccess;
    t.advance(DAY);
    t.restic.failBackup = "unable to open repository";
    const result = await t.cmd("run", { notify: true });
    expect(result.code).toBe(1);
    expect(t.status()?.targets["usb"]?.lastSuccess).toBe(before);
    expect(t.status()?.targets["usb"]?.lastError?.message).toBe("Fatal: unable to open repository");
    expect(t.notifications).toHaveLength(1);
  });

  test("check forces a repository check and a test restore", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    await t.cmd("run");
    t.restic.calls.length = 0;
    const result = await t.cmd("check", { target: "usb" });
    expect(result.code).toBe(0);
    expect(t.restic.calls.map((c) => c.cmd[3] ?? c.cmd[1])).toEqual(["version", "cat", "backup", "check", "restore"]);
    expect(t.restic.calls[3]?.cmd).toContain("--read-data-subset=5%");
  });

  test("no target, an unknown target, or no Restic", async () => {
    const t = setup();
    expect((await t.cmd("run")).out).toContain("No backup target is configured");
    await t.cmd("init", { target: "usb", repository: t.repo });
    expect((await t.cmd("run", { target: "cloud" })).out).toContain('No backup target named "cloud"');
    const none = await backup(t.vault, { sub: "run", notify: true }, { ...t.deps, restic: null }, t.vault);
    expect(none.code).toBe(2);
    expect(t.notifications).toEqual(["Lares backup: Backup of test failed: Restic is not available."]);
  });
});

describe("doctor and status", () => {
  test("missing, then fresh, then stale; --staged never checks backups", async () => {
    const t = setup();
    const at = (ms: number) => () => ms;
    const now = t.deps.now();
    const codes = async (clock: () => number) =>
      JSON.parse((await doctor({ vault: t.vault, json: true, only: "backup", wallClock: clock })).out).backup.map(
        (f: { code: string; severity: string }) => `${f.severity}:${f.code}`,
      );
    expect(await codes(at(now))).toEqual(["warning:backup.unconfigured"]);
    await t.cmd("init", { target: "usb", repository: t.repo });
    expect(await codes(at(now))).toEqual(["error:backup.missing"]);
    await t.cmd("run");
    expect(await codes(at(now))).toEqual([]);
    expect(await codes(at(now + 4 * DAY))).toEqual(["warning:backup.stale"]);
    expect(await codes(at(now + 15 * DAY))).toEqual(["error:backup.stale"]);
    const status = await t.cmd("status");
    expect(status.out).toContain("last backup: 2026-12-07T12:00:00.000Z");

    writeFileSync(join(t.vault, BACKUP_STATUS_PATH), "{ not json");
    expect(await codes(at(now))).toEqual(["error:backup.status-invalid"]);
  });
});

describe("lares backup none (ADR 0020)", () => {
  const codes = async (vault: string) =>
    JSON.parse((await doctor({ vault, json: true, only: "backup" })).out).backup.map(
      (f: { code: string; severity: string }) => `${f.severity}:${f.code}`,
    );

  test("needs the phrase typed in a terminal; then doctor's only finding is a warning that stays", async () => {
    const refused = setup();
    const before = readFileSync(join(refused.vault, MANIFEST_PATH), "utf8");
    const no = await refused.cmd("none");
    expect(no.code).toBe(2);
    expect(no.out).toContain("Nothing was changed");
    expect(readFileSync(join(refused.vault, MANIFEST_PATH), "utf8")).toBe(before);

    const t = setup({ typed: NO_BACKUP_PHRASE });
    const yes = await t.cmd("none");
    expect(yes.code).toBe(0);
    expect(t.typed[0]).toContain("only copy");
    const manifest = readFileSync(join(t.vault, MANIFEST_PATH), "utf8");
    expect(manifest).toContain("mode: none");
    expect(manifest).toContain("confirmed: 2026-12-07");
    expect(await codes(t.vault)).toEqual(["warning:backup.none"]);
    expect((await t.cmd("status")).out).toContain("mode: none");

    // `lares backup init` switches back: the record is replaced by a local target and the usual checks.
    await t.cmd("init", { target: "usb", repository: t.repo });
    const after = readFileSync(join(t.vault, MANIFEST_PATH), "utf8");
    expect(after).toContain("mode: local");
    expect(after).not.toContain("confirmed");
    expect(await codes(t.vault)).toEqual(["error:backup.missing"]);
  });

  test("refuses while targets are configured", async () => {
    const t = setup({ typed: NO_BACKUP_PHRASE });
    await t.cmd("init", { target: "usb", repository: t.repo });
    const out = await t.cmd("none");
    expect(out.code).toBe(2);
    expect(out.out).toContain("Remove them from manifest.yaml first");
    expect(t.typed).toEqual([]);
  });
});

describe("lares backup external (v0.3.0)", () => {
  const codes = async (vault: string) =>
    JSON.parse((await doctor({ vault, json: true, only: "backup" })).out).backup.map(
      (f: { code: string; severity: string }) => `${f.severity}:${f.code}`,
    );
  const manifestOf = (vault: string) => readFileSync(join(vault, MANIFEST_PATH), "utf8");

  test("records the choice without a terminal, restic or a password; doctor says it can't verify", async () => {
    const t = setup({ password: null });
    const result = await t.cmd("external", { description: "Time Machine to a NAS" });
    expect(result.code).toBe(0);
    expect(result.out).toContain("managed outside Lares (confirmed 2026-12-07)");
    expect(result.out).toContain("Lares can't see them");
    // No typed phrase was asked, nothing ran, nothing was stored.
    expect(t.typed).toEqual([]);
    expect(t.restic.calls).toEqual([]);
    expect(t.store.saved.size).toBe(0);
    const manifest = manifestOf(t.vault);
    expect(manifest).toContain("mode: external");
    expect(manifest).toContain("confirmed: 2026-12-07");
    expect(manifest).toContain("description: Time Machine to a NAS");
    expect(existsSync(join(t.vault, BACKUP_STATUS_PATH))).toBe(false);

    expect(await codes(t.vault)).toEqual(["info:backup.external"]);
    const doctorOut = JSON.parse((await doctor({ vault: t.vault, json: true, only: "backup" })).out);
    expect(doctorOut.ok).toBe(true);
    expect(doctorOut.backup[0].message).toContain("Time Machine to a NAS");
    expect(doctorOut.backup[0].message).toContain("can't see them");

    const status = await t.cmd("status");
    expect(status.code).toBe(0);
    expect(status.out).toContain("mode: external");
    expect(status.out).toContain("has not verified them");
    expect(status.out).not.toMatch(/last backup/);
  });

  test("works without a description; running it again changes nothing, or only the description", async () => {
    const t = setup();
    expect((await t.cmd("external")).code).toBe(0);
    expect(manifestOf(t.vault)).not.toContain("description");
    const first = manifestOf(t.vault);
    t.advance(3 * DAY);
    const again = await t.cmd("external");
    expect(again.code).toBe(0);
    expect(again.out).toContain("already records");
    expect(manifestOf(t.vault)).toBe(first);
    // A new description keeps the original confirmation date.
    const changed = await t.cmd("external", { description: "Arq to Backblaze B2" });
    expect(changed.code).toBe(0);
    const manifest = manifestOf(t.vault);
    expect(manifest).toContain("confirmed: 2026-12-07");
    expect(manifest).toContain("description: Arq to Backblaze B2");
  });

  test("refuses a description that isn't one plain line, or that holds a secret", async () => {
    const t = setup();
    const before = manifestOf(t.vault);
    for (const description of ["", "two\nlines", "x".repeat(200), "rclone to https://robin:hunter2@host/b"]) {
      const result = await t.cmd("external", { description });
      expect(result.code).toBe(2);
      expect(result.out).toContain("Nothing was changed");
    }
    expect(manifestOf(t.vault)).toBe(before);
  });

  test("refuses while Lares-managed targets are configured, and says how to leave them", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const before = manifestOf(t.vault);
    const result = await t.cmd("external");
    expect(result.code).toBe(2);
    expect(result.out).toContain("usb");
    expect(result.out).toContain("Remove them from .lares/manifest.yaml first");
    expect(manifestOf(t.vault)).toBe(before);
  });

  test("run, check and schedule explain that there is nothing for Lares to run", async () => {
    const t = setup();
    await t.cmd("external", { description: "Time Machine" });
    t.restic.calls.length = 0;
    for (const sub of ["run", "check", "schedule"]) {
      const result = await t.cmd(sub);
      expect(result.code).toBe(2);
      expect(result.out).toContain("managed outside Lares");
      expect(result.out).toContain("lares backup init");
    }
    expect(t.restic.calls).toEqual([]);
    expect(existsSync(join(t.deps.home, ".config/systemd"))).toBe(false);
  });

  test("switching: from none (typed) and back to none (typed again), and from Lares-managed to external", async () => {
    const t = setup({ typed: NO_BACKUP_PHRASE });
    await t.cmd("none");
    expect(manifestOf(t.vault)).toContain("mode: none");
    // none -> external needs no terminal and replaces the record.
    expect((await t.cmd("external", { description: "Time Machine" })).code).toBe(0);
    expect(manifestOf(t.vault)).toContain("mode: external");
    expect(manifestOf(t.vault)).not.toContain("mode: none");
    // external -> none is the risky direction: the phrase is asked again, and the description goes.
    expect(t.typed.length).toBe(1);
    expect((await t.cmd("none")).code).toBe(0);
    expect(t.typed.length).toBe(2);
    expect(manifestOf(t.vault)).toContain("mode: none");
    expect(manifestOf(t.vault)).not.toContain("description");
    expect(await codes(t.vault)).toEqual(["warning:backup.none"]);

    // A vault that has Lares-managed targets can move to external after the owner removes them.
    const u = setup();
    await u.cmd("init", { target: "usb", repository: u.repo });
    writeFileSync(join(u.vault, MANIFEST_PATH), manifestOf(u.vault).replace(/backup:[\s\S]*$/, ""));
    expect((await u.cmd("external")).code).toBe(0);
    expect(await codes(u.vault)).toEqual(["info:backup.external"]);
  });

  test("`backup none` for an external vault is refused without the typed phrase and changes nothing", async () => {
    const t = setup();
    await t.cmd("external", { description: "Time Machine" });
    const before = manifestOf(t.vault);
    const result = await t.cmd("none");
    expect(result.code).toBe(2);
    expect(result.out).toContain("Nothing was changed");
    expect(manifestOf(t.vault)).toBe(before);
  });

  test("the first Lares target ends the external record: Lares makes and verifies the backup itself", async () => {
    const t = setup();
    await t.cmd("external", { description: "Time Machine" });
    const init = await t.cmd("init", { target: "usb", repository: t.repo });
    expect(init.code).toBe(0);
    expect(init.out).toContain("replaces the record that backups are managed outside Lares");
    const manifest = manifestOf(t.vault);
    expect(manifest).toContain("mode: local");
    expect(manifest).not.toMatch(/confirmed|description/);
    // Back to the usual checks: no backup yet is an error, not the external warning.
    expect(await codes(t.vault)).toEqual(["error:backup.missing"]);
    const run = await t.cmd("run");
    expect(run.code).toBe(0);
    expect(run.out).toContain("test restore matches the vault");
  });

  test("a hand-edited manifest with an external record and targets is an invalid config", async () => {
    const t = setup();
    await t.cmd("external");
    await t.cmd("init", { target: "usb", repository: t.repo }); // ends the record: now local
    writeFileSync(
      join(t.vault, MANIFEST_PATH),
      `${manifestOf(t.vault).replace("mode: local", "mode: external\n  confirmed: 2026-12-07")}`,
    );
    expect(await codes(t.vault)).toEqual(["error:backup.config-invalid"]);
  });
});

describe("lares backup schedule", () => {
  test("writes the definition under the home folder and prints the activation command without running it", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    t.restic.calls.length = 0;
    const result = await t.cmd("schedule", { at: "07:30" });
    expect(result.code).toBe(0);
    const unit = `lares-backup-test-${scheduleKey(t.vault, "linux")}`;
    expect(result.out).toContain(`systemctl --user daemon-reload && systemctl --user enable --now ${unit}.timer`);
    const service = readFileSync(join(t.deps.home, `.config/systemd/user/${unit}.service`), "utf8");
    expect(service).toContain(`ExecStart="${join(t.vault, ".lares/bin/lares")}" "backup" "run" "--notify"`);
    expect(service).toContain(`\nWorkingDirectory=${t.vault}\n`);
    expect(service).toContain("/opt/bun/bin:/opt/restic:");
    expect(readFileSync(join(t.deps.home, `.config/systemd/user/${unit}.timer`), "utf8")).toContain("07:30:00");
    // Only `restic version` ran: no scheduler command.
    expect(t.restic.calls.map((c) => c.cmd[1])).toEqual(["version"]);
    expect((await t.cmd("schedule", { at: "25:00" })).code).toBe(2);
  });

  test("macOS and Windows definitions land in their folders; Windows XML is UTF-16 with a BOM", async () => {
    const mac = setup({ platform: "darwin" });
    await mac.cmd("init", { target: "usb", repository: mac.repo });
    expect((await mac.cmd("schedule")).out).toContain("launchctl bootstrap gui/$(id -u)");
    const macLabel = `lares.backup.test-${scheduleKey(mac.vault, "darwin")}`;
    expect(existsSync(join(mac.deps.home, `Library/LaunchAgents/${macLabel}.plist`))).toBe(true);

    const win = setup({ platform: "win32" });
    await win.cmd("init", { target: "usb", repository: win.repo });
    const local = join(win.outside, "LocalAppData");
    const result = await backup(
      win.vault,
      { sub: "schedule" },
      { ...win.deps, env: { ...win.deps.env, LOCALAPPDATA: local } },
      win.vault,
    );
    const winName = `backup-test-${scheduleKey(win.vault, "win32")}`;
    expect(result.out).toContain(`schtasks /Create /TN "Lares\\${winName}"`);
    const bytes = readFileSync(join(local, "lares", `${winName}.xml`));
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xfe]);
    expect(new TextDecoder("utf-16le").decode(bytes.subarray(2))).toContain("lares.cmd</Command>");
    expect(utf16le("A")).toEqual(new Uint8Array([0xff, 0xfe, 0x41, 0]));
  });
});

describe("vaults with the same name (#10): no shared password entry or schedule", () => {
  const OTHER_PASSWORD = "Second-Throwaway-Pass-9";

  /** A second vault also named "test", on the same machine: same fake store, fake Restic and home folder. */
  function secondVault(t: ReturnType<typeof setup>) {
    const vault = tempVault({ git: false });
    cleanups.push(vault.cleanup);
    write(vault.dir, "notes/b.md", "# B\n");
    const repo = join(t.outside, "repo-2");
    const deps: BackupDeps = { ...t.deps, readPassword: async () => OTHER_PASSWORD };
    const cmd = (sub: string, extra: Partial<BackupArgs> = {}) => backup(vault.dir, { sub, ...extra }, deps, vault.dir);
    return { vault: vault.dir, repo, cmd };
  }

  test("a second vault's init never replaces the first one's password, and both keep backing up", async () => {
    const t = setup();
    expect((await t.cmd("init", { target: "usb", repository: t.repo })).code).toBe(0);
    const b = secondVault(t);
    expect((await b.cmd("init", { target: "usb", repository: b.repo })).code).toBe(0);
    expect(t.store.saved.get(accountOf(t.repo))).toBe(PASSWORD);
    expect(t.store.saved.get(accountOf(b.repo))).toBe(OTHER_PASSWORD);
    expect(t.store.saved.has(legacyCredentialAccount("test", "usb"))).toBe(false);
    expect((await t.cmd("run")).code).toBe(0);
    expect((await b.cmd("run")).code).toBe(0);
    expect(t.restic.repos.get(t.repo)?.snapshots).toHaveLength(1);
    expect(t.restic.repos.get(b.repo)?.snapshots).toHaveLength(1);
  });

  test("a password goes only to the repository's own 128-bit entry; no other entry is replaced", async () => {
    const t = setup();
    const account = accountOf(t.repo);
    expect(account).toMatch(/^lares\/test\/usb\/[0-9a-f]{32}$/);
    // Entries that aren't this repository's: the shared pre-v0.6.0 one, another repository's, an 8-digit shape.
    const others = new Map([
      [legacyCredentialAccount("test", "usb"), "legacy-password-1"],
      [accountOf(join(t.outside, "repo-elsewhere")), "other-repository-2"],
      ["lares/test/usb/0a1b2c3d", "short-hash-3"],
      [`lares/test/other/${shortHash(t.repo, sha256)}`, "other-target-4"],
    ]);
    for (const [key, value] of others) t.store.saved.set(key, value);
    expect((await t.cmd("init", { target: "usb", repository: t.repo })).code).toBe(0);
    expect(t.store.saved.get(account)).toBe(PASSWORD);
    for (const [key, value] of others) expect(t.store.saved.get(key)).toBe(value);
    expect(t.store.saved.size).toBe(others.size + 1);
  });

  test("shortHash and credentialAccount (CLI SHA-256) agree with SHA-256 on every padding length, and on paths with non-ASCII text", () => {
    const samples = [
      ...Array.from({ length: 140 }, (_, n) => "x".repeat(n)),
      "/Volumes/Disk/brain",
      "C:\\Users\\Robin Vale\\Mi cerebro\\ñandú ✓",
      "sftp:robin@host.example:/srv/backups/brain 😀",
      "\ud800 lone surrogate",
    ];
    for (const sample of samples) {
      const expected = new Bun.CryptoHasher("sha256").update(new TextEncoder().encode(sample)).digest("hex");
      expect(shortHash(sample, sha256)).toBe(expected.slice(0, 32));
    }
    // FIPS 180-4 example messages (the third spans two blocks), and a lone surrogate encoded as U+FFFD.
    expect(shortHash("", sha256)).toBe("e3b0c44298fc1c149afbf4c8996fb924");
    expect(shortHash("abc", sha256)).toBe("ba7816bf8f01cfea414140de5dae2223");
    expect(shortHash("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", sha256)).toBe(
      "248d6a61d20638b8e5c026930c3e6039",
    );
    expect(shortHash("\ud800", sha256)).toBe(shortHash("\ufffd", sha256));
    // Entries and schedules named before this change (by an in-core SHA-256) keep the same names.
    expect(credentialAccount("brain", "usb", "/Volumes/Disk/brain", sha256)).toBe(
      "lares/brain/usb/2b8561c88e083795e165180b983d28f9",
    );
  });

  test("a target set up before v0.6.0 still reads its old entry, which is never written; init moves it", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    // What a pre-v0.6.0 install left: the password under the vault-name-only entry.
    const legacy = legacyCredentialAccount("test", "usb");
    t.store.saved.delete(accountOf(t.repo));
    t.store.saved.set(legacy, PASSWORD);
    t.restic.calls.length = 0;
    const run = await t.cmd("run");
    expect(run.code).toBe(0);
    expect(run.out).toContain(`reads its password from the entry used before v0.6.0 (${legacy})`);
    const backupCall = t.restic.calls.find((c) => c.cmd[3] === "backup");
    expect(backupCall?.env?.["RESTIC_PASSWORD_COMMAND"]).toBe(`fake-store ${legacy}`);
    expect([...t.store.saved.keys()]).toEqual([legacy]); // nothing written by run
    expectNoPasswordLeak(t.restic.calls);
    // Reconnecting gives the target its own entry; the old one is left for the owner to remove.
    expect((await t.cmd("init", { target: "usb" })).code).toBe(0);
    expect(t.store.saved.get(accountOf(t.repo))).toBe(PASSWORD);
    expect(t.store.saved.get(legacy)).toBe(PASSWORD);
    const after = await t.cmd("run");
    expect(after.code).toBe(0);
    expect(after.out).not.toContain("before v0.6.0");
  });

  test("an old entry another vault replaced fails with how to fix it, and changes nothing", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const legacy = legacyCredentialAccount("test", "usb");
    t.store.saved.delete(accountOf(t.repo));
    t.store.saved.set(legacy, OTHER_PASSWORD); // the pre-v0.6.0 collision
    const run = await t.cmd("run", { notify: true });
    expect(run.code).toBe(1);
    expect(run.out).toContain("open repository failed");
    expect(run.out).toContain("`lares backup init usb`");
    expect(t.notifications).toHaveLength(1);
    expect([...t.store.saved.entries()]).toEqual([[legacy, OTHER_PASSWORD]]);
  });

  test("a second vault gets its own schedule; the first one's file is untouched", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    expect((await t.cmd("schedule", { at: "07:30" })).code).toBe(0);
    const dir = join(t.deps.home, ".config/systemd/user");
    const firstFiles = readdirSync(dir).sort();
    const first = firstFiles.map((f) => readFileSync(join(dir, f), "utf8"));
    const b = secondVault(t);
    await b.cmd("init", { target: "usb", repository: b.repo });
    const second = await b.cmd("schedule", { at: "09:00" });
    expect(second.code).toBe(0);
    expect(scheduleKey(b.vault, "linux")).not.toBe(scheduleKey(t.vault, "linux"));
    expect(firstFiles.map((f) => readFileSync(join(dir, f), "utf8"))).toEqual(first);
    const unit = `lares-backup-test-${scheduleKey(b.vault, "linux")}`;
    expect(readFileSync(join(dir, `${unit}.service`), "utf8")).toContain(`WorkingDirectory=${b.vault}\n`);
    expect(readdirSync(dir)).toHaveLength(4);
  });

  test("two paths to one vault folder share one schedule (the key follows symlinks)", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const alias = join(t.outside, "alias");
    symlinkSync(t.vault, alias);
    expect(scheduleKey(alias, "linux")).toBe(scheduleKey(t.vault, "linux"));
    const dir = join(t.deps.home, ".config/systemd/user");
    expect((await t.cmd("schedule", { at: "07:30" })).code).toBe(0);
    const files = readdirSync(dir).sort();
    expect(files).toHaveLength(2);
    // Through the alias: the same definition, rewritten, with nothing said about a second job.
    const viaAlias = await backup(alias, { sub: "schedule", at: "08:00" }, t.deps, alias);
    expect(viaAlias.code).toBe(0);
    expect(viaAlias.out).not.toContain("twice");
    expect(readdirSync(dir).sort()).toEqual(files);
    expect(readFileSync(join(dir, files[1] as string), "utf8")).toContain("08:00:00");
    // And a definition written under another name for the same folder (an older alias key) is reported, not removed.
    const stray = systemdDefinition({
      vaultName: "test",
      key: "0123456789abcdef0123456789abcdef",
      vault: alias,
      shim: join(alias, ".lares/bin/lares"),
      pathDirs: [],
      hour: 13,
      minute: 0,
    });
    for (const file of stray.files) writeFileSync(join(t.deps.home, file.path), file.text);
    const again = await t.cmd("schedule");
    expect(again.code).toBe(0);
    expect(again.out).toContain("lares-backup-test-0123456789abcdef0123456789abcdef.service also runs this vault");
    expect(again.out).toContain(
      "systemctl --user disable --now lares-backup-test-0123456789abcdef0123456789abcdef.timer",
    );
    expect(readdirSync(dir)).toHaveLength(4);
  });

  test("after the vault moved, the schedule of the old place is reported, and nothing is removed or replaced", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const gone = join(t.outside, "old-place");
    const oldKey = scheduleKey(gone, "linux");
    expect(oldKey).not.toBe(scheduleKey(t.vault, "linux"));
    const old = systemdDefinition({
      vaultName: "test",
      key: oldKey,
      vault: gone,
      shim: join(gone, ".lares/bin/lares"),
      pathDirs: [],
      hour: 3,
      minute: 0,
    });
    const dir = join(t.deps.home, ".config/systemd/user");
    mkdirSync(dir, { recursive: true });
    for (const file of old.files) writeFileSync(join(t.deps.home, file.path), file.text);
    const before = old.files.map((f) => readFileSync(join(t.deps.home, f.path), "utf8"));
    // Another vault named the same that still exists is none of its business, and another name is never looked at.
    const elsewhere = join(t.outside, "still-there");
    mkdirSync(elsewhere);
    const other = systemdDefinition({
      vaultName: "test",
      key: "ffffffffffffffffffffffffffffffff",
      vault: elsewhere,
      shim: join(elsewhere, "lares"),
      pathDirs: [],
      hour: 4,
      minute: 0,
    });
    for (const file of other.files) writeFileSync(join(t.deps.home, file.path), file.text);
    writeFileSync(join(dir, "lares-backup-unrelated-0a1b2c3d.service"), "[Service]\nWorkingDirectory=/nowhere\n");

    const result = await t.cmd("schedule");
    expect(result.code).toBe(0);
    expect(result.out).toContain(`lares-backup-test-${oldKey}.service runs ${gone}, which no longer exists`);
    expect(result.out).toContain(`systemctl --user disable --now lares-backup-test-${oldKey}.timer`);
    expect(result.out).not.toContain("ffffffff");
    expect(result.out).not.toContain("unrelated");
    expect(old.files.map((f) => readFileSync(join(t.deps.home, f.path), "utf8"))).toEqual(before);
    expect(readdirSync(dir)).toHaveLength(7);
    expect(existsSync(join(dir, `lares-backup-test-${scheduleKey(t.vault, "linux")}.service`))).toBe(true);
  });

  test("macOS and Windows: definitions of the old place are found by their own file names", async () => {
    const mac = setup({ platform: "darwin" });
    await mac.cmd("init", { target: "usb", repository: mac.repo });
    const gone = join(mac.outside, "old-place");
    const macOld = launchdDefinition({
      vaultName: "test",
      key: scheduleKey(gone, "darwin"),
      vault: gone,
      shim: join(gone, "lares"),
      pathDirs: [],
      hour: 3,
      minute: 0,
    });
    mkdirSync(join(mac.deps.home, "Library/LaunchAgents"), { recursive: true });
    writeFileSync(join(mac.deps.home, macOld.files[0]?.path as string), macOld.files[0]?.text as string);
    const macResult = await mac.cmd("schedule");
    expect(macResult.out).toContain("which no longer exists");
    expect(macResult.out).toContain(`launchctl bootout gui/$(id -u)/lares.backup.test-${scheduleKey(gone, "darwin")}`);

    const win = setup({ platform: "win32" });
    await win.cmd("init", { target: "usb", repository: win.repo });
    const local = join(win.outside, "LocalAppData");
    const deps = { ...win.deps, env: { ...win.deps.env, LOCALAPPDATA: local } };
    const winGone = join(win.outside, "old-place");
    const winOld = taskSchedulerDefinition(
      {
        vaultName: "test",
        key: scheduleKey(winGone, "win32"),
        vault: winGone,
        shim: join(winGone, "lares.cmd"),
        pathDirs: [],
        hour: 3,
        minute: 0,
      },
      "2026-12-07",
    );
    const oldFile = join(local, "lares", `backup-test-${scheduleKey(winGone, "win32")}.xml`);
    mkdirSync(join(local, "lares"), { recursive: true });
    writeFileSync(oldFile, utf16le(winOld.files[0]?.text as string));
    const bytes = readFileSync(oldFile);
    const winResult = await backup(win.vault, { sub: "schedule" }, deps, win.vault);
    expect(winResult.code).toBe(0);
    expect(winResult.out).toContain("which no longer exists");
    expect(winResult.out).toContain(`schtasks /Delete /TN "Lares\\backup-test-${scheduleKey(winGone, "win32")}" /F`);
    expect(readFileSync(oldFile)).toEqual(bytes);
  });

  test("a schedule from before v0.6.0 that runs this vault is updated in place, unquoted (#11)", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const dir = join(t.deps.home, ".config/systemd/user");
    mkdirSync(dir, { recursive: true });
    const old = join(dir, "lares-backup-test.service");
    writeFileSync(old, `[Service]\nType=oneshot\nWorkingDirectory="${t.vault}"\nExecStart="x"\n`);
    writeFileSync(join(dir, "lares-backup-test.timer"), "[Timer]\nOnCalendar=*-*-* 13:00:00\n");
    const result = await t.cmd("schedule", { at: "08:15" });
    expect(result.code).toBe(0);
    expect(result.out).toContain("Updated the schedule written before v0.6.0 in place");
    expect(result.out).toContain("enable --now lares-backup-test.timer");
    expect(readdirSync(dir).sort()).toEqual(["lares-backup-test.service", "lares-backup-test.timer"]);
    expect(readFileSync(old, "utf8")).toContain(`\nWorkingDirectory=${t.vault}\n`);
    expect(readFileSync(join(dir, "lares-backup-test.timer"), "utf8")).toContain("08:15:00");
  });

  test("a schedule from before v0.6.0 for another vault is left as it is", async () => {
    const t = setup({ platform: "darwin" });
    await t.cmd("init", { target: "usb", repository: t.repo });
    const dir = join(t.deps.home, "Library/LaunchAgents");
    mkdirSync(dir, { recursive: true });
    const theirs = join(dir, "lares.backup.test.plist");
    const elsewhere = join(t.outside, "other-vault");
    mkdirSync(elsewhere);
    const text = `<plist><dict><key>WorkingDirectory</key>\n\t<string>${elsewhere}</string></dict></plist>\n`;
    writeFileSync(theirs, text);
    const result = await t.cmd("schedule");
    expect(result.code).toBe(0);
    expect(result.out).toContain(`Left unchanged: ${theirs}`);
    expect(result.out).toContain(elsewhere);
    expect(result.out).not.toContain("no longer exists");
    expect(readFileSync(theirs, "utf8")).toBe(text);
    expect(existsSync(join(dir, `lares.backup.test-${scheduleKey(t.vault, "darwin")}.plist`))).toBe(true);
  });

  test("a file at this vault's own schedule name that runs another folder, or can't be read, is never replaced", async () => {
    const t = setup({ platform: "darwin" });
    await t.cmd("init", { target: "usb", repository: t.repo });
    const dir = join(t.deps.home, "Library/LaunchAgents");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `lares.backup.test-${scheduleKey(t.vault, "darwin")}.plist`);
    for (const text of ["<plist><key>WorkingDirectory</key><string>/elsewhere</string></plist>", "garbled"]) {
      writeFileSync(path, text);
      const result = await t.cmd("schedule");
      expect(result.code).toBe(1);
      expect(result.out).toContain("Nothing was written");
      expect(readFileSync(path, "utf8")).toBe(text);
    }
    // Its own file is rewritten as before.
    rmSync(path);
    expect((await t.cmd("schedule")).code).toBe(0);
    expect((await t.cmd("schedule", { at: "06:00" })).code).toBe(0);
    expect(readFileSync(path, "utf8")).toContain("<integer>6</integer>");
  });

  test("Windows: an older task file of this vault (UTF-16) is recognised and updated in place", async () => {
    const t = setup({ platform: "win32" });
    await t.cmd("init", { target: "usb", repository: t.repo });
    const local = join(t.outside, "LocalAppData");
    const deps = { ...t.deps, env: { ...t.deps.env, LOCALAPPDATA: local } };
    mkdirSync(join(local, "lares"), { recursive: true });
    const old = join(local, "lares", "backup-test.xml");
    writeFileSync(old, utf16le(`<Task><WorkingDirectory>${t.vault.toUpperCase()}</WorkingDirectory></Task>`));
    const result = await backup(t.vault, { sub: "schedule" }, deps, t.vault);
    expect(result.code).toBe(0);
    expect(result.out).toContain('schtasks /Create /TN "Lares\\backup-test"');
    expect(readdirSync(join(local, "lares"))).toEqual(["backup-test.xml"]);
  });

  test("Linux: a vault folder that a systemd unit can't hold is refused before anything is written", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const odd = join(t.outside, "trailing ");
    mkdirSync(join(odd, ".lares"), { recursive: true });
    writeFileSync(
      join(odd, MANIFEST_PATH),
      "lares: 0.0.0\nvault:\n  name: test\nbackup:\n  targets:\n    - name: usb\n      repository: /r\n",
    );
    const result = await backup(odd, { sub: "schedule" }, t.deps, odd);
    expect(result.code).toBe(2);
    expect(result.out).toContain("starts or ends with a space");
    expect(existsSync(join(t.deps.home, ".config"))).toBe(false);
  });
});

describe("test-restore folders: the marker, and leftovers of a hard stop removed by the next check", () => {
  /** A pid that is no longer running: a process that has already exited. */
  const deadPid = () => Bun.spawnSync(["true"]).pid;
  const created = "2026-12-01T10:00:00.000Z";
  const markerOf = (pid: number, host = hostname(), extra: object = {}) => ({
    pid,
    host,
    vault: "/vaults/test",
    created,
    ...extra,
  });

  /** A folder as an interrupted check leaves it: private, a restored copy, and (unless null) the marker. */
  function leftover(parent: string, name: string, marker: object | string | null) {
    const dir = join(parent, name);
    write(dir, "restore/notes/a.md", "# A decrypted copy\n");
    chmodSync(dir, 0o700);
    if (marker !== null)
      writeFileSync(join(dir, RESTORE_MARKER), typeof marker === "string" ? marker : JSON.stringify(marker));
    return dir;
  }

  test("each restore folder carries a full marker and is gone after the check", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    let marker: Record<string, unknown> | null = null;
    const deps: BackupDeps = {
      ...t.deps,
      run: async (cmd, options) => {
        if (cmd[3] === "restore") {
          const into = cmd[cmd.indexOf("--target") + 1] as string;
          marker = JSON.parse(readFileSync(join(into, "..", RESTORE_MARKER), "utf8"));
          expect(options?.control).toBeDefined(); // the restore can be stopped on an interruption
        }
        return t.restic.run(cmd, options);
      },
    };
    expect((await backup(t.vault, { sub: "check" }, deps, t.vault)).code).toBe(0);
    expect(marker as unknown).toEqual({
      pid: process.pid,
      host: hostname(),
      vault: t.vault,
      created: new Date(t.deps.now()).toISOString(),
    });
    expect(parseRestoreMarker(JSON.stringify(marker))).toEqual(marker);
    expect(t.temps.length).toBeGreaterThan(0);
    for (const dir of t.temps) expect(existsSync(dir)).toBe(false);
  });

  test("the next check removes only well-formed, private leftovers of this user and machine with nothing running", async () => {
    const t = setup();
    await t.cmd("init", { target: "usb", repository: t.repo });
    const dead = deadPid();
    const stale = leftover(t.outside, "restore-AAAAAA", markerOf(dead));
    const staleWithChild = leftover(t.outside, "restore-AAAAAB", markerOf(dead, hostname(), { child: deadPid() }));
    const running = leftover(t.outside, "restore-BBBBBB", markerOf(process.pid));
    const resticRunning = leftover(t.outside, "restore-BBBBBC", markerOf(dead, hostname(), { child: process.pid }));
    const elsewhere = leftover(t.outside, "restore-CCCCCC", markerOf(dead, `${hostname()}-other`));
    const unconfirmed = [
      leftover(t.outside, "restore-DDDDDD", null),
      leftover(t.outside, "restore-EEEEEE", "{not json"),
      leftover(t.outside, "restore-EEEEEF", { pid: dead, host: hostname() }), // the pre-hardening shape: no vault, no time
      leftover(t.outside, "restore-EEEEEG", markerOf(dead, hostname(), { note: "x" })), // an unknown key
      leftover(t.outside, "restore-EEEEEH", markerOf(dead, hostname(), { created: "yesterday" })),
      leftover(t.outside, "restore-EEEEEI", markerOf(dead, hostname(), { vault: "relative/path" })),
      leftover(t.outside, "restore-EEEEEJ", markerOf(dead, hostname(), { child: "1234" })),
      leftover(t.outside, "restore-EEEEEK", markerOf(-1)),
      leftover(t.outside, "restore-EEEEEL", JSON.stringify(markerOf(dead)) + " ".repeat(5000)), // too large
    ];
    // Well-formed markers, but contents Lares never leaves: each stays, with its unrelated file.
    const extraFile = leftover(t.outside, "restore-GGGGGG", markerOf(dead));
    writeFileSync(join(extraFile, "unrelated.txt"), "not Lares's");
    const restoreIsFile = join(t.outside, "restore-GGGGGH");
    mkdirSync(restoreIsFile, { mode: 0o700 });
    writeFileSync(join(restoreIsFile, RESTORE_MARKER), JSON.stringify(markerOf(dead)));
    writeFileSync(join(restoreIsFile, "restore"), "a file, not a folder");
    const linkTarget = join(t.outside, "linked-elsewhere");
    write(linkTarget, "keep.md", "# Must survive\n");
    const restoreIsLink = join(t.outside, "restore-GGGGGI");
    mkdirSync(restoreIsLink, { mode: 0o700 });
    writeFileSync(join(restoreIsLink, RESTORE_MARKER), JSON.stringify(markerOf(dead)));
    symlinkSync(linkTarget, join(restoreIsLink, "restore"));
    const markerIsLink = leftover(t.outside, "restore-GGGGGJ", null);
    writeFileSync(join(t.outside, "marker-elsewhere.json"), JSON.stringify(markerOf(dead)));
    symlinkSync(join(t.outside, "marker-elsewhere.json"), join(markerIsLink, RESTORE_MARKER));
    const shared = leftover(t.outside, "restore-GGGGGK", markerOf(dead));
    chmodSync(shared, 0o755); // not private: not a folder makeTempDir made
    const unrelated = [
      leftover(t.outside, "restore-keep", markerOf(dead)), // another name length
      leftover(t.outside, "restored-AAAAA", markerOf(dead)), // another prefix
      leftover(t.outside, "notes-AAAAAAAA", markerOf(dead)),
    ];
    writeFileSync(join(t.outside, "restore-FFFFFF"), "a file, not a folder");
    symlinkSync(linkTarget, join(t.outside, "restore-FFFFFG"));

    const result = await t.cmd("check");
    expect(result.code).toBe(0);
    for (const dir of [stale, staleWithChild]) {
      expect(existsSync(dir)).toBe(false);
      expect(result.out).toContain(`Removed a folder left by an interrupted test restore: ${dir}`);
    }
    const kept = [running, resticRunning, elsewhere, ...unconfirmed, extraFile, restoreIsFile, restoreIsLink];
    for (const dir of [...kept, markerIsLink, shared, ...unrelated]) {
      expect(existsSync(dir)).toBe(true);
      expect(existsSync(join(dir, "restore"))).toBe(true);
    }
    for (const dir of [...unconfirmed, extraFile, restoreIsFile, restoreIsLink, markerIsLink, shared]) {
      expect(result.out).toContain(`Left in place: ${dir} looks like an earlier test-restore folder`);
    }
    expect(existsSync(join(extraFile, "unrelated.txt"))).toBe(true);
    expect(readFileSync(join(linkTarget, "keep.md"), "utf8")).toBe("# Must survive\n");
    expect(existsSync(join(t.outside, "marker-elsewhere.json"))).toBe(true);
    expect(result.out).toContain(`Left in place: ${elsewhere} is a test-restore folder of another machine`);
    expect(result.out).toContain(`Left in place: ${resticRunning} is a test-restore folder of an interrupted check`);
    expect(result.out).not.toContain(running); // a check still running is not a leftover
    for (const dir of unrelated) expect(result.out).not.toContain(dir);
    expect(result.out).not.toContain("restore-FFFFFF");
    expect(result.out).not.toContain("restore-FFFFFG");
    expect(existsSync(join(t.outside, "restore-FFFFFF"))).toBe(true);
    expect(existsSync(t.repo)).toBe(false); // the fake repository lives in memory; nothing else was touched
  });

  test("sweepRestoreLeftovers reads liveness and the host through its parameters", () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "lares-sweep-test-")));
    cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    const current = join(parent, "lares-restore-ZZZZZZ");
    mkdirSync(current);
    const a = leftover(parent, "lares-restore-AAAAAA", markerOf(42, "machine"));
    const none = { removed: [], unconfirmed: [], foreign: [], kept: [] };
    expect(sweepRestoreLeftovers(current, () => true, "machine")).toEqual(none);
    expect(sweepRestoreLeftovers(current, () => false, "another")).toEqual({ ...none, foreign: [a] });
    expect(sweepRestoreLeftovers(current, () => false, "machine")).toEqual({ ...none, removed: [a] });
    expect(existsSync(current)).toBe(true);
  });

  test("a leftover whose check is gone but whose Restic may still write stays until that process ends", () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "lares-sweep-test-")));
    cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    const current = join(parent, "lares-restore-ZZZZZZ");
    mkdirSync(current);
    const a = leftover(parent, "lares-restore-AAAAAA", markerOf(42, "machine", { child: 43 }));
    const none = { removed: [], unconfirmed: [], foreign: [], kept: [] };
    expect(sweepRestoreLeftovers(current, (pid) => pid === 43, "machine")).toEqual({ ...none, kept: [a] });
    expect(existsSync(join(a, "restore/notes/a.md"))).toBe(true);
    expect(sweepRestoreLeftovers(current, () => false, "machine")).toEqual({ ...none, removed: [a] });
  });
});

describe("edges (text only: no real credential store, scheduler or notification is used)", () => {
  function recorder(): { run: Runner; calls: { cmd: readonly string[]; stdin?: string }[] } {
    const calls: { cmd: readonly string[]; stdin?: string }[] = [];
    return {
      calls,
      run: async (cmd, options = {}) => {
        calls.push({ cmd, ...(options.stdin !== undefined ? { stdin: options.stdin } : {}) });
        return { code: 0, stdout: "", stderr: "" };
      },
    };
  }

  test("Keychain: the password goes to `security -i` on stdin, as hex, never in argv", async () => {
    const r = recorder();
    const store = keychainStore(r.run);
    expect(await store.store("lares/brain/usb", PASSWORD)).toEqual({ ok: true });
    expect(r.calls[0]?.cmd).toEqual(["security", "-i"]);
    expect(r.calls[0]?.stdin).toContain(`-X ${Buffer.from(PASSWORD).toString("hex")}`);
    expect(r.calls[0]?.stdin).not.toContain(PASSWORD);
    expect(store.passwordCommand("lares/brain/usb")).toBe(
      "security find-generic-password -s lares-restic -a lares/brain/usb -w",
    );
  });

  test("Secret Service: secret-tool reads the password from stdin", async () => {
    const r = recorder();
    const store = secretServiceStore(r.run);
    await store.store("lares/brain/usb", PASSWORD);
    expect(r.calls[0]?.cmd.join(" ")).not.toContain(PASSWORD);
    expect(r.calls[0]?.stdin).toBe(PASSWORD);
    expect(store.passwordCommand("lares/brain/usb")).toBe(
      "secret-tool lookup service lares-restic account lares/brain/usb",
    );
  });

  test("Credential Manager: encoded PowerShell, the password on stdin", async () => {
    const r = recorder();
    const store = credentialManagerStore(r.run);
    await store.store("lares/brain/usb", PASSWORD);
    expect(r.calls[0]?.cmd.join(" ")).not.toContain(PASSWORD);
    expect(r.calls[0]?.stdin).toBe(PASSWORD);
    expect(r.calls[0]?.cmd.at(-1)).toBe(encodePowerShell(windowsWriteScript("lares/brain/usb")));
    expect(windowsReadScript("o'brien")).toContain("'lares-restic:o''brien'");
    expect(windowsWriteScript("lares/brain/usb")).toContain("[Console]::In.ReadToEnd()");
    expect(Buffer.from(encodePowerShell("ab"), "base64")).toEqual(Buffer.from([0x61, 0, 0x62, 0]));
    expect(store.passwordCommand("lares/brain/usb")).toStartWith(
      "powershell.exe -NoProfile -NonInteractive -EncodedCommand ",
    );
  });

  test("notifications are fixed commands with plain text", () => {
    expect(notifyCommand("darwin", "Lares backup", 'Backup "x" failed')).toEqual([
      "osascript",
      "-e",
      'display notification "Backup x failed" with title "Lares backup"',
    ]);
    expect(notifyCommand("linux", "Lares backup", "Backup failed")).toEqual([
      "notify-send",
      "--urgency=critical",
      "Lares backup",
      "Backup failed",
    ]);
    expect(notifyCommand("win32", "t", "m")[3]).toBe("-EncodedCommand");
  });

  test("Restic's environment drops other RESTIC_* settings", () => {
    expect(
      resticEnv(
        { PATH: "/bin", RESTIC_PASSWORD: "x", RESTIC_REPOSITORY: "y", RESTIC_CACHE_DIR: "/c", AWS_PROFILE: "p" },
        "cmd",
      ),
    ).toEqual({ PATH: "/bin", RESTIC_CACHE_DIR: "/c", AWS_PROFILE: "p", RESTIC_PASSWORD_COMMAND: "cmd" });
  });

  test("repository locations", () => {
    expect(normalizeRepository("../backups/brain", "/home/robin/x")).toBe("/home/robin/backups/brain");
    expect(normalizeRepository("local:/mnt/usb", "/x")).toBe("/mnt/usb");
    expect(normalizeRepository("sftp:host:/srv/brain", "/x")).toBe("sftp:host:/srv/brain");
    expect(normalizeRepository("rclone:remote:brain", "/x")).toBe("rclone:remote:brain");
  });
});
