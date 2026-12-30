/**
 * Test doubles for `lares backup` (LARES-032). No test touches a real credential store, scheduler,
 * notification system or Restic repository outside a temporary folder.
 *
 * - `fakeStore`: an in-memory credential store; Restic's password command is `fake-store <account>`.
 * - `fileStore`: a store backed by 0600 files in a temporary folder outside the vault; the password command is
 *   `cat <file>`. Used with the real Restic binary in the end-to-end test.
 * - `fakeRestic`: a Runner that behaves like the parts of Restic that `lares backup` uses, and records calls.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isBackupExcluded } from "@lares/core";
import { readTree } from "../src/backup.ts";
import type { CredentialStore } from "../src/credentials.ts";
import type { Runner } from "../src/process.ts";

export function fakeStore(): CredentialStore & { readonly saved: Map<string, string> } {
  const saved = new Map<string, string>();
  return {
    label: "fake store",
    saved,
    passwordCommand: (account) => `fake-store ${account}`,
    async store(account, password) {
      saved.set(account, password);
      return { ok: true };
    },
  };
}

export function fileStore(dir: string): CredentialStore {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (account: string) => join(dir, account.replace(/[^a-z0-9-]/g, "_"));
  return {
    label: "test file store",
    passwordCommand: (account) => `cat ${file(account)}`,
    async store(account, password) {
      writeFileSync(file(account), password, { mode: 0o600 });
      chmodSync(file(account), 0o600);
      return { ok: true };
    },
  };
}

export interface Call {
  readonly cmd: readonly string[];
  readonly env: Readonly<Record<string, string>> | undefined;
  readonly stdin: string | undefined;
}

interface Snapshot {
  readonly id: string;
  readonly files: Map<string, { bytes: Buffer; mode: number }>;
}

export interface FakeRestic {
  readonly run: Runner;
  readonly calls: Call[];
  readonly repos: Map<string, { id: string; password: string; snapshots: Snapshot[] }>;
  /** `restore` corrupts the named file, `corruptTimes` times (a damaged backup). */
  corrupt?: string;
  corruptTimes: number;
  /** Next `backup` fails with this message. */
  failBackup?: string | undefined;
  /** This command finds the repository locked by another process. */
  locked?: string;
  version: string;
}

export function fakeRestic(store: ReturnType<typeof fakeStore>): FakeRestic {
  const fake: FakeRestic = {
    calls: [],
    repos: new Map(),
    version: "0.20.0",
    corruptTimes: 0,
    run: async (cmd, options = {}) => {
      fake.calls.push({ cmd: [...cmd], env: options.env, stdin: options.stdin });
      const [, ...args] = cmd;
      if (args[0] === "version") return { code: 0, stdout: `restic ${fake.version} compiled with go\n`, stderr: "" };
      if (args[0] !== "-r") return { code: 127, stdout: "", stderr: "unexpected" };
      const repoPath = args[1] as string;
      const [command, ...rest] = args.slice(2);
      const passwordCommand = options.env?.["RESTIC_PASSWORD_COMMAND"];
      const password =
        passwordCommand !== undefined
          ? store.saved.get(passwordCommand.replace(/^fake-store /, ""))
          : (options.stdin ?? undefined);
      const repo = fake.repos.get(repoPath);
      if (command === "init") {
        if (repo !== undefined) return { code: 1, stdout: "", stderr: "Fatal: config file already exists" };
        fake.repos.set(repoPath, {
          id: Bun.hash(`${repoPath}:${fake.repos.size}:${fake.calls.length}`).toString(16).padStart(16, "0"),
          password: password ?? "",
          snapshots: [],
        });
        return { code: 0, stdout: "created restic repository\n", stderr: "" };
      }
      if (repo === undefined) return { code: 10, stdout: "", stderr: "Fatal: repository does not exist" };
      if (password !== repo.password) return { code: 12, stdout: "", stderr: "Fatal: wrong password or no key found" };
      if (command === fake.locked) {
        // What Restic 0.20.0 prints, with its exit code 11.
        const stderr = [
          "unable to create lock in backend: repository is already locked exclusively by PID 41 on host by robin (UID 1, GID 1)",
          "lock was created at 2026-12-07 12:00:00 (1s ago)",
          "storage ID 0123abcd",
          "the `unlock` command can be used to remove stale locks",
        ].join("\n");
        return { code: 11, stdout: "", stderr };
      }
      switch (command) {
        case "cat":
          return { code: 0, stdout: JSON.stringify({ version: 2, id: repo.id }), stderr: "" };
        case "backup": {
          if (fake.failBackup !== undefined) {
            const message = fake.failBackup;
            fake.failBackup = undefined;
            return { code: 1, stdout: "", stderr: `Fatal: ${message}` };
          }
          const cwd = options.cwd as string;
          const excludes = rest.flatMap((a, i) => (rest[i - 1] === "--exclude" ? [a] : []));
          const files = new Map<string, { bytes: Buffer; mode: number }>();
          let newest = 0;
          for (const [path, entry] of readTree(cwd, "linux")) {
            newest = Math.max(newest, entry.mtimeMs);
            if (entry.kind !== "file") continue;
            const excluded = excludes.some((e) => join(cwd, path).startsWith(`${e}/`) || path.split("/").includes(e));
            if (excluded !== isBackupExcluded(path)) throw new Error(`exclude mismatch for ${path}`);
            files.set(path, { bytes: readFileSync(join(cwd, path)), mode: entry.executable ? 0o755 : 0o644 });
          }
          const id = `${repo.snapshots.length + 1}`.padStart(8, "0").repeat(8);
          repo.snapshots.push({ id, files });
          // The snapshot's start is only compared with the vault files' modification times, so it is taken from
          // them (just after the newest file read), never from a clock: neither the tests' fixed clock nor the real
          // one (mixing the fixed clock with file times broke once the real date passed it).
          const start = new Date(newest + 1).toISOString();
          const summary = { message_type: "summary", snapshot_id: id, backup_start: start };
          return { code: 0, stdout: `${JSON.stringify(summary)}\n`, stderr: "" };
        }
        case "forget":
        case "check":
          return { code: 0, stdout: "", stderr: "" };
        case "restore": {
          const snapshot = repo.snapshots.find((s) => s.id === rest[0]);
          const target = rest[rest.indexOf("--target") + 1] as string;
          if (snapshot === undefined) return { code: 1, stdout: "", stderr: "Fatal: no snapshot" };
          for (const [path, { bytes, mode }] of snapshot.files) {
            mkdirSync(dirname(join(target, path)), { recursive: true });
            writeFileSync(join(target, path), bytes, { mode });
          }
          if (fake.corrupt !== undefined && fake.corruptTimes > 0) {
            writeFileSync(join(target, fake.corrupt), "corrupted");
            fake.corruptTimes--;
          }
          return { code: 0, stdout: "", stderr: "" };
        }
        default:
          return { code: 1, stdout: "", stderr: `Fatal: unknown command ${command}` };
      }
    },
  };
  return fake;
}
