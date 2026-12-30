/**
 * `lares backup` (LARES-032, ADR 0004): a thin wrapper around Restic.
 *
 *   init <target> --repository <repo>   create (or connect) a repository; the password goes to the OS credential store
 *   init <target>                       reconnect a target the manifest already lists (recovery on a new machine)
 *   run [target] [--notify]             back up; monthly prune, check and test restore; status file; notify on failure
 *   check [target]                      back up, `restic check`, then a test restore compared with the vault
 *   status                              the status file and doctor's backup findings (no network, no password)
 *   schedule [--at HH:MM]               write the daily scheduler definition and print how to activate it
 *   none                                record "no backup" after a typed confirmation (ADR 0020)
 *   external [--description <text>]     record backups managed outside Lares, once the owner approved in chat
 *
 * The password never appears in argv, an environment variable, a log or a file inside the vault: Restic gets
 * it from the credential store through RESTIC_PASSWORD_COMMAND, or on stdin during `init`. Every Restic run
 * gets a scrubbed environment, so RESTIC_* variables of other Restic setups on the machine are never used.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  addBackupTarget,
  BACKEND_AUTH_HINT,
  BACKUP_STATUS_PATH,
  type BackupConfigResult,
  type BackupStatus,
  type BackupTarget,
  backupDescriptionProblem,
  backupFindings,
  bindTargetStatus,
  CHECK_SUBSET,
  compareRestore,
  compareVersions,
  credentialAccount,
  EMPTY_STATUS,
  inlineCredential,
  isBackupExcluded,
  isTargetName,
  launchdDefinition,
  legacyCredentialAccount,
  MANIFEST_PATH,
  MIN_RESTIC_VERSION,
  maintenanceDue,
  NO_BACKUP_PHRASE,
  type Platform,
  parseBackupConfig,
  parseBackupStatus,
  parseTimeOfDay,
  parseYamlMapping,
  RETENTION,
  resticExcludeArgs,
  type ScheduleDefinition,
  type SchedulerKind,
  scheduleFileKey,
  scheduleWorkingDirectory,
  serializeBackupStatus,
  setBackupMode,
  shortHash,
  systemdDefinition,
  systemdPathProblem,
  type TargetStatus,
  type TreeEntry,
  targetStatus,
  taskSchedulerDefinition,
  updateTargetStatus,
  verifyDue,
} from "@lares/core";
import type { CredentialStore } from "./credentials.ts";
import { type CommandResult, isVault } from "./doctor.ts";
import { sha256 } from "./lock.ts";
import { ChildControl, type ChildHandle, type Runner } from "./process.ts";
import { VaultLockBusy, withVaultLock } from "./vault-lock.ts";

export interface BackupDeps {
  /** Runs Restic and the credential/notification tools. */
  readonly run: Runner;
  /** Absolute path of the Restic binary, or null when it isn't installed. */
  readonly restic: string | null;
  readonly store: CredentialStore;
  readonly notify: (title: string, message: string) => Promise<void>;
  /** Wall clock, epoch milliseconds. */
  readonly now: () => number;
  /** Creates a new private (0700) temporary folder outside the vault. */
  readonly makeTempDir: () => string;
  /** Stats the vault's entries for the test restore. Tests inject it to change the tree mid-read. */
  readonly lstat?: Lstat;
  /** The parent environment; RESTIC_* variables are removed before Restic runs. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Shows `message` and asks the owner to type `phrase` on their own terminal; true only when it matches.
   * False without a terminal, so an agent or a script can't confirm it.
   */
  readonly confirmTyped: (message: string, phrase: string) => Promise<boolean>;
  /** Asks the user for the repository password (twice when `confirm`); null when cancelled. */
  readonly readPassword: (confirm: boolean) => Promise<string | null>;
  readonly platform: Platform;
  /** The user's home folder (scheduler files go under it). */
  readonly home: string;
  /** Folders the scheduled job needs on PATH (Bun's folder; Restic's is added). */
  readonly pathDirs: readonly string[];
}

export interface BackupArgs {
  readonly sub: string | undefined;
  readonly target?: string;
  readonly repository?: string;
  readonly notify?: boolean;
  readonly at?: string;
  readonly json?: boolean;
  readonly description?: string;
}

export const BACKUP_USAGE = `Usage: lares backup <command> [options]

  init <target> --repository <repo>   Create a Restic repository (or connect an existing one) and keep its
                                      password in the OS credential store. The password is asked on the
                                      terminal, or read from stdin when piped (for example from a password
                                      manager's CLI). Never pass it as an argument.
  init <target>                       Reconnect a target already in manifest.yaml (a restored vault or a new
                                      machine): checks the password against its repository and stores it again
  run [target] [--notify]             Back up every target (or one). Monthly: forget --prune, check and a test
                                      restore. --notify shows an OS notification on failure (the scheduler uses it)
  check [target]                      Back up, run \`restic check\`, then restore into a temporary folder and
                                      compare it with the vault byte for byte
  status [--json]                     Last backup, last verified restore and problems (no network, no password)
  schedule [--at HH:MM]               Write the daily scheduler definition (default 13:00) and print the
                                      command that activates it
  none                                Record that this vault has no backup, after you type a confirmation in
                                      your terminal. Doctor then warns that this machine is the only copy.
                                      \`lares backup init\` switches back at any time
  external [--description <text>]     Record that backups are made and managed outside Lares (another tool, the
                                      OS or a service), after the owner approved it in chat: no terminal needed.
                                      Lares can't see those backups, so doctor says it can't verify them. The
                                      description is one short line naming the tool or service; never a password
                                      or an address with a sign-in. Run it again to change the description.
                                      \`lares backup init\` switches to Lares-managed backups at any time`;

const MIN_PASSWORD = 12;
const LONG_MS = 4 * 60 * 60_000;
const SHORT_MS = 120_000;
/** Restic's exit codes. */
const RESTIC_NO_REPOSITORY = 10;
const RESTIC_WRONG_PASSWORD = 12;
const REMOTE_BACKEND = /^(sftp|rest|s3|b2|azure|gs|swift|rclone):/;

interface Vault {
  readonly root: string;
  readonly name: string;
  readonly manifestText: string;
  readonly targets: readonly BackupTarget[];
  readonly mode: string | undefined;
  readonly config: BackupConfigResult;
}

function loadVault(vaultArg: string): Vault | string {
  const root = resolve(vaultArg);
  if (!isVault(root)) return `Not a Lares vault: ${root} (no .lares/ folder). Use --vault <path>.`;
  let manifestText: string;
  try {
    manifestText = readFileSync(join(root, MANIFEST_PATH), "utf8");
  } catch {
    return `Can't read ${MANIFEST_PATH}.`;
  }
  const parsed = parseYamlMapping(manifestText);
  if (!parsed.ok) return `${MANIFEST_PATH}: ${parsed.message}`;
  const name = (parsed.value["vault"] as Record<string, unknown> | undefined)?.["name"];
  if (typeof name !== "string") return `${MANIFEST_PATH} has no vault name.`;
  const config = parseBackupConfig(parsed.value);
  if (!config.ok) return `${MANIFEST_PATH}: ${config.message}`;
  return { root, name, manifestText, targets: config.targets, mode: config.mode, config };
}

export function readStatus(root: string): BackupStatus | null {
  let text: string | null = null;
  try {
    text = readFileSync(join(root, BACKUP_STATUS_PATH), "utf8");
  } catch {
    text = null;
  }
  return parseBackupStatus(text);
}

function writeStatus(root: string, status: BackupStatus): void {
  const path = join(root, BACKUP_STATUS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, serializeBackupStatus(status));
  renameSync(`${path}.tmp`, path);
}

/** What one run learned about a target: the repository it opened (if it did) and the times it produced. */
interface TargetChange {
  readonly target: BackupTarget;
  readonly repositoryId: string | null;
  readonly patch: Partial<TargetStatus>;
}

const newer = (next: string | undefined, current: string | undefined): next is string =>
  next !== undefined && (current === undefined || Date.parse(next) >= Date.parse(current));

/** `status` with a run's change merged in: for each result, the later time wins. */
function mergeTargetChange(status: BackupStatus, change: TargetChange): BackupStatus {
  const { target, repositoryId, patch } = change;
  const bound = repositoryId === null ? status : bindTargetStatus(status, target, repositoryId);
  const current = bound.targets[target.name];
  const { lastSuccess, lastSnapshot, lastVerified, lastMaintenance, lastError } = patch;
  return updateTargetStatus(bound, target.name, {
    ...(newer(lastSuccess, current?.lastSuccess) && lastSnapshot !== undefined ? { lastSuccess, lastSnapshot } : {}),
    ...(newer(lastVerified, current?.lastVerified) ? { lastVerified } : {}),
    ...(newer(lastMaintenance, current?.lastMaintenance) ? { lastMaintenance } : {}),
    ...(lastError !== undefined && newer(lastError.at, current?.lastError?.at) ? { lastError } : {}),
  });
}

const STATUS_LOCK = "backup-status";

/**
 * Adds a change to the status file as it is now, not as this run first read it, so overlapping backup commands
 * keep each other's results. The lock covers only the read and the write, never a Restic run. Returns why nothing
 * was written, without the lock holder's process or computer: the text can end up in the scheduler's log.
 */
async function recordStatus(root: string, change: TargetChange): Promise<string | null> {
  try {
    await withVaultLock(
      root,
      STATUS_LOCK,
      async () => writeStatus(root, mergeTargetChange(readStatus(root) ?? EMPTY_STATUS, change)),
      { timeoutMs: 10_000 },
    );
    return null;
  } catch (error) {
    if (!(error instanceof VaultLockBusy)) throw error;
    const lock = `.lares/state/${STATUS_LOCK}.lock`;
    return `${change.target.name}: the result was not recorded, because ${lock} is held. Run the command again; if no \`lares backup\` is running for this vault, delete ${lock} first.`;
  }
}

/** The parent environment without any RESTIC_* variable except the cache folder. */
export function resticEnv(
  env: Readonly<Record<string, string | undefined>>,
  passwordCommand: string | null,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (key.startsWith("RESTIC_") && key !== "RESTIC_CACHE_DIR") continue;
    clean[key] = value;
  }
  if (passwordCommand !== null) clean["RESTIC_PASSWORD_COMMAND"] = passwordCommand;
  return clean;
}

/** Restic's last error line, without progress noise. */
function resticError(stderr: string, fallback: string): string {
  const lines = stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const fatal = lines.find((l) => l.startsWith("Fatal:"));
  return (fatal ?? lines.at(-1) ?? fallback).slice(0, 300);
}

/** Restic's exit code when another process holds a conflicting lock on the repository. */
const RESTIC_LOCKED = 11;

/** Why a Restic command failed. A locked repository gets what to do about it, not Restic's last line alone. */
function resticFailure(out: { code: number; stderr: string } | null, fallback: string): string {
  const stderr = out?.stderr ?? "";
  if (out?.code !== RESTIC_LOCKED && !stderr.includes("repository is already locked")) {
    return resticError(stderr, fallback);
  }
  // Restic's own line names the holder's process, computer and user: it goes into no status file or log.
  return `repository is already locked. Another Restic process, such as a second \`lares backup\`, may be using it: wait for it to finish, then run this command again. Don't remove the lock of a running process. If this persists for over 30 minutes and no Restic is running on any machine that uses this repository, \`restic -r <repository> unlock\` removes stale locks.`;
}

class Restic {
  /** Targets that use another credential entry than their own (a pre-v0.6.0 one, found by `useAccount`). */
  private readonly accounts = new Map<string, string>();

  constructor(
    private readonly deps: BackupDeps,
    private readonly bin: string,
    private readonly vault: Vault,
  ) {}

  /** The credential entry Restic reads this target's password from. */
  account(target: BackupTarget): string {
    return this.accounts.get(target.name) ?? credentialAccount(this.vault.name, target.name, target.repository, sha256);
  }

  /** Reads the target's password from another entry from now on, or from its own again with null. */
  useAccount(target: BackupTarget, account: string | null): void {
    if (account === null) this.accounts.delete(target.name);
    else this.accounts.set(target.name, account);
  }

  get storeLabel(): string {
    return this.deps.store.label;
  }

  private passwordCommand(target: BackupTarget): string {
    return this.deps.store.passwordCommand(this.account(target));
  }

  /** Runs Restic against a target with the password from the credential store (or on stdin). */
  async exec(
    target: BackupTarget,
    args: readonly string[],
    options: { readonly stdinPassword?: string; readonly timeoutMs?: number; readonly control?: ChildControl } = {},
  ) {
    const usesStdin = options.stdinPassword !== undefined;
    return this.deps.run([this.bin, "-r", target.repository, ...args], {
      cwd: this.vault.root,
      env: resticEnv(this.deps.env, usesStdin ? null : this.passwordCommand(target)),
      replaceEnv: true,
      ...(usesStdin ? { stdin: options.stdinPassword } : {}),
      timeoutMs: options.timeoutMs ?? LONG_MS,
      ...(options.control !== undefined ? { control: options.control } : {}),
    });
  }
}

/** Restic's repository ID from `restic cat config` output, or null. */
function repositoryIdOf(stdout: string): string | null {
  try {
    const id = (JSON.parse(stdout) as { id?: unknown }).id;
    return typeof id === "string" && id !== "" ? id : null;
  } catch {
    return null;
  }
}

async function resticVersion(deps: BackupDeps): Promise<string | null> {
  if (deps.restic === null) return null;
  const out = await deps.run([deps.restic, "version"], { env: resticEnv(deps.env, null), replaceEnv: true });
  if (out === null || out.code !== 0) return null;
  return /restic (\d+\.\d+\.\d+)/.exec(out.stdout)?.[1] ?? null;
}

async function requireRestic(deps: BackupDeps): Promise<string | CommandResult> {
  const version = await resticVersion(deps);
  if (deps.restic === null || version === null) {
    return {
      code: 2,
      out: `Restic ${MIN_RESTIC_VERSION} or later is needed: https://restic.readthedocs.io/en/stable/020_installation.html`,
    };
  }
  if ((compareVersions(version, MIN_RESTIC_VERSION) ?? -1) < 0) {
    return {
      code: 2,
      out: `Restic ${version} is too old; ${MIN_RESTIC_VERSION} or later is needed (\`restic self-update\`).`,
    };
  }
  return deps.restic;
}

/** Why there is nothing to back up: no target, or a choice that has none. */
function noTargets(vault: Vault, add: string): string {
  if (vault.mode === "external")
    return `Backups of ${vault.name} are managed outside Lares (backup.mode external), so there is nothing for Lares to run. To let Lares make them instead, add a target with ${add}.`;
  if (vault.mode === "none") return `${vault.name} records no backup (backup.mode none). To add one, use ${add}.`;
  return `No backup target is configured. Add one with ${add}.`;
}

/** A local repository path made absolute; remote backends are kept as written. */
export function normalizeRepository(repository: string, cwd: string): string {
  if (REMOTE_BACKEND.test(repository)) return repository;
  const path = repository.startsWith("local:") ? repository.slice("local:".length) : repository;
  return resolve(cwd, path);
}

const inside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

// ---------------------------------------------------------------------------------------------------------------

export async function backupInit(
  vaultArg: string,
  args: BackupArgs,
  deps: BackupDeps,
  cwd: string,
): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  const name = args.target;
  if (name === undefined || !isTargetName(name)) {
    return { code: 2, out: `backup init needs a target name in lowercase-with-dashes.\n\n${BACKUP_USAGE}` };
  }
  const listed = vault.targets.find((t) => t.name === name);
  if (args.repository === undefined && listed === undefined)
    return { code: 2, out: `backup init needs --repository <repo>.\n\n${BACKUP_USAGE}` };
  const repository =
    args.repository === undefined ? (listed as BackupTarget).repository : normalizeRepository(args.repository, cwd);
  // Checked first, so no message below repeats an address with a password or token in it.
  const credential = inlineCredential(repository);
  if (credential !== null) {
    return {
      code: 2,
      out: `The repository address can't be used: ${credential}, and it would be stored in ${MANIFEST_PATH} and committed. ${BACKEND_AUTH_HINT} Nothing was changed.`,
    };
  }
  // A target the manifest already lists (a restored vault, a new machine) is reconnected: same repository only.
  const reconnect = listed !== undefined;
  if (listed !== undefined && listed.repository !== repository) {
    return {
      code: 2,
      out: `The backup target "${name}" in ${MANIFEST_PATH} uses ${listed.repository}, not the repository given. To reconnect it, run \`lares backup init ${name}\` without --repository; for another repository, choose a new target name.`,
    };
  }
  if (!REMOTE_BACKEND.test(repository) && inside(repository, vault.root)) {
    return { code: 2, out: "The repository can't be inside the vault: choose another disk or folder." };
  }
  const bin = await requireRestic(deps);
  if (typeof bin !== "string") return bin;
  const target: BackupTarget = { name, repository };
  const restic = new Restic(deps, bin, vault);

  const password = await deps.readPassword(!reconnect);
  if (password === null || password === "") return { code: 2, out: "No password given; nothing was changed." };

  // Probe with the password on stdin: an existing repository must accept it; a new one is created with it.
  const probe = await restic.exec(target, ["cat", "config"], { stdinPassword: password, timeoutMs: SHORT_MS });
  if (probe === null) return { code: 2, out: "Restic could not be run." };
  let created = false;
  if (probe.code === RESTIC_WRONG_PASSWORD) {
    return {
      code: 1,
      out: `The repository at ${repository} exists, and this password doesn't open it. Nothing was changed.`,
    };
  }
  if (probe.code === RESTIC_NO_REPOSITORY && reconnect) {
    return {
      code: 1,
      out: `No Restic repository answers at ${repository}, so the "${name}" target can't be reconnected. Check that the disk is mounted or the remote is reachable. Nothing was changed.`,
    };
  }
  if (probe.code === RESTIC_NO_REPOSITORY) {
    if (password.length < MIN_PASSWORD) {
      return { code: 2, out: `Use a password of at least ${MIN_PASSWORD} characters for a new repository.` };
    }
    const init = await restic.exec(target, ["init"], { stdinPassword: password, timeoutMs: SHORT_MS });
    if (init === null || init.code !== 0) {
      return { code: 1, out: `restic init failed: ${resticFailure(init, "no output")}` };
    }
    created = true;
  } else if (probe.code !== 0) {
    return { code: 1, out: `Can't open ${repository}: ${resticFailure(probe, `restic exit ${probe.code}`)}` };
  }

  // The repository's own entry: never another vault's, even one with the same name and target name (#10).
  const account = credentialAccount(vault.name, name, repository, sha256);
  const stored = await deps.store.store(account, password);
  if (!stored.ok) {
    return {
      code: 1,
      out: `${created ? `The repository was created at ${repository}, but the` : "The"} password could not be saved in the ${deps.store.label}: ${stored.message}`,
    };
  }
  // Round trip: Restic must open the repository with the password from the store.
  const check = await restic.exec(target, ["cat", "config"], { timeoutMs: SHORT_MS });
  if (check === null || check.code !== 0) {
    return {
      code: 1,
      out: `The password was saved in the ${deps.store.label}, but Restic can't read it back: ${resticFailure(check, "no output")}`,
    };
  }

  const repositoryId = repositoryIdOf(check.stdout);
  if (repositoryId === null) return { code: 1, out: `Restic opened ${repository} but reported no repository ID.` };

  if (!reconnect) {
    const edited = addBackupTarget(vault.manifestText, target);
    if (!edited.ok) return { code: 1, out: edited.message };
    writeFileSync(join(vault.root, MANIFEST_PATH), edited.text);
  }
  // Times recorded for another repository under this name don't carry over: this one starts unverified.
  const unrecorded = await recordStatus(vault.root, { target, repositoryId, patch: {} });
  return {
    code: 0,
    out: [
      ...(unrecorded === null ? [] : [unrecorded]),
      `${created ? "Created" : reconnect ? "Reconnected" : "Connected"} the "${name}" backup target: ${repository}`,
      `The password is in the ${deps.store.label} (account ${account}). Keep it in your password manager and on paper too:`,
      "without it this backup can't be restored.",
      ...(vault.mode === "external" && !reconnect
        ? [
            "This replaces the record that backups are managed outside Lares: Lares now makes and verifies this backup. Any other backup you keep is yours to manage.",
          ]
        : []),
      "",
      `Next: \`lares backup run ${name}\` (backs up and verifies a test restore), then \`lares backup schedule\`.`,
    ].join("\n"),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The vault tree, for the restore comparison.

type Lstat = (path: string) => { readonly mode: number; readonly mtimeMs: number };

/** The included entries of one folder, by name, with their type. */
function listFolder(root: string, rel: string) {
  return readdirSync(join(root, rel), { withFileTypes: true })
    .map((entry) => ({ entry, path: rel === "" ? entry.name : `${rel}/${entry.name}` }))
    .filter(({ path }) => !isBackupExcluded(path));
}

const listingKeys = (listing: ReturnType<typeof listFolder>) =>
  new Set(
    listing.map(({ entry, path }) => {
      const type = entry.isSymbolicLink() ? "l" : entry.isDirectory() ? "d" : entry.isFile() ? "f" : "o";
      return `${type}:${path}`;
    }),
  );

/** The error code for a folder whose entries changed while the tree was read. */
const LISTING_CHANGED = "LARES_LISTING_CHANGED";

/**
 * Files and symlinks under `root` (vault-relative, forward slashes), skipping excluded paths. Every folder is
 * listed again once everything has been read: an entry moved from a folder not yet listed into one already listed
 * would otherwise be left out with no error. A folder whose names or types differ throws.
 */
export function readTree(root: string, platform: Platform, lstat: Lstat = lstatSync): Map<string, TreeEntry> {
  const entries = new Map<string, TreeEntry>();
  const listed = new Map<string, Set<string>>();
  const walk = (rel: string) => {
    const listing = listFolder(root, rel);
    listed.set(rel, listingKeys(listing));
    for (const { entry, path } of listing) {
      const full = join(root, path);
      const stat = lstat(full);
      if (entry.isSymbolicLink()) {
        entries.set(path, { kind: "symlink", target: readlinkSync(full), mtimeMs: stat.mtimeMs });
      } else if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile()) {
        const digest = new Bun.CryptoHasher("sha256").update(readFileSync(full)).digest("hex");
        const executable = platform !== "win32" && (stat.mode & 0o100) !== 0;
        entries.set(path, { kind: "file", digest, executable, mtimeMs: stat.mtimeMs });
      }
    }
  };
  walk("");
  for (const [rel, before] of listed) {
    const after = listingKeys(listFolder(root, rel));
    const changed = [...after].find((key) => !before.has(key)) ?? [...before].find((key) => !after.has(key));
    if (changed !== undefined) {
      const path = join(root, changed.slice(changed.indexOf(":") + 1));
      throw Object.assign(new Error(`${path} changed while the tree was read`), { code: LISTING_CHANGED, path });
    }
  }
  return entries;
}

/** How often the vault is read again when an entry appears, disappears or changes type under the walk. */
const TREE_READS = 5;
const CHANGED_UNDER_READ = new Set(["ENOENT", "ENOTDIR", "EISDIR", "EINVAL", LISTING_CHANGED]);

/**
 * The whole tree, or why it could not be read. An entry that comes or goes mid-walk (a lock or temporary file, a
 * renamed or moved note) may mean another one was missed, so nothing is skipped: the tree is read again from the
 * start, and a tree that never reads whole is a failure, never a partial result.
 */
function readWholeTree(root: string, platform: Platform, lstat?: Lstat): Map<string, TreeEntry> | string {
  for (let read = 1; ; read++) {
    try {
      return readTree(root, platform, lstat);
    } catch (error) {
      const { code, path } = error as NodeJS.ErrnoException;
      if (code === undefined) throw error;
      const where = path === undefined ? "" : ` ${relative(root, path)}`;
      if (!CHANGED_UNDER_READ.has(code)) return `couldn't read${where} (${code}). Nothing was verified.`;
      if (read === TREE_READS) {
        return `files kept changing while they were read (last:${where}), so nothing was verified. Run \`lares backup check\` again when nothing is writing to the vault.`;
      }
    }
  }
}

interface StepFailure {
  readonly step: string;
  readonly message: string;
}

interface Snapshot {
  readonly id: string;
  readonly startMs: number;
}

async function backupOnce(restic: Restic, target: BackupTarget, vault: Vault, platform: Platform) {
  const out = await restic.exec(target, [
    "backup",
    "--json",
    "--quiet",
    "--tag",
    "lares",
    ...resticExcludeArgs(vault.root, platform === "win32" ? "\\" : "/"),
    ".",
  ]);
  if (out === null) return { step: "backup", message: "Restic could not be run or timed out." } satisfies StepFailure;
  // Exit 3: some files could not be read. The snapshot is incomplete, so it does not count.
  if (out.code !== 0) return { step: "backup", message: resticFailure(out, `restic exit ${out.code}`) };
  for (const line of out.stdout.split("\n").reverse()) {
    try {
      const msg = JSON.parse(line) as { message_type?: string; snapshot_id?: string; backup_start?: string };
      if (msg.message_type === "summary" && msg.snapshot_id !== undefined && msg.backup_start !== undefined) {
        return { id: msg.snapshot_id, startMs: Date.parse(msg.backup_start) } satisfies Snapshot;
      }
    } catch {
      // not a JSON line
    }
  }
  return { step: "backup", message: "Restic reported no snapshot." };
}

const isFailure = (value: Snapshot | StepFailure): value is StepFailure => "step" in value;

// ---------------------------------------------------------------------------------------------------------------
// Test-restore folders. They hold a decrypted copy of the vault, so they must not outlive the check. They are
// removed when it ends; when the process is interrupted (Ctrl+C, a closed terminal, the scheduler stopping the
// job), once the Restic process restoring into them is known to be gone; and, after a hard stop (a kill, a crash,
// a power cut), by the next check. A folder is removed only when Lares can show it is its own and that nothing
// still writes into it; anything else is left in place and reported.

/** The marker file inside each test-restore folder (JSON: pid, host, vault, created, and child once Restic runs). */
export const RESTORE_MARKER = ".lares-restore.json";
/** The folder Restic restores into, inside a test-restore folder. */
export const RESTORE_SUBDIR = "restore";
const INTERRUPT_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type InterruptSignal = (typeof INTERRUPT_SIGNALS)[number];
const SIGNAL_NUMBERS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const;
/** After an interruption, how long Restic gets to end on the forwarded signal, then after SIGKILL. */
const STOP_GRACE_MS = 5_000;
const STOP_KILL_MS = 2_000;
/** A marker is a few hundred bytes; anything much larger is not one Lares wrote. */
const MARKER_MAX_BYTES = 4096;

export interface RestoreMarker {
  /** The `lares backup` process that made the folder. */
  readonly pid: number;
  readonly host: string;
  readonly vault: string;
  /** ISO time the folder was made. */
  readonly created: string;
  /** The Restic process restoring into it, once started. */
  readonly child?: number;
}

const isPid = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** The marker, or null unless it is exactly what Lares writes: these keys and no others, each well formed. */
export function parseRestoreMarker(text: string): RestoreMarker | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  const hasChild = Object.hasOwn(record, "child");
  if (keys !== (hasChild ? "child,created,host,pid,vault" : "created,host,pid,vault")) return null;
  const { pid, host, vault, created, child } = record;
  if (!isPid(pid) || (hasChild && !isPid(child))) return null;
  if (typeof host !== "string" || host === "" || typeof vault !== "string" || !isAbsolute(vault)) return null;
  if (typeof created !== "string") return null;
  const time = Date.parse(created);
  if (Number.isNaN(time) || new Date(time).toISOString() !== created) return null;
  return { pid, host, vault, created, ...(hasChild ? { child: child as number } : {}) };
}

function writeRestoreMarker(dir: string, marker: RestoreMarker): void {
  writeFileSync(join(dir, RESTORE_MARKER), JSON.stringify(marker), { mode: 0o600 });
}

/**
 * Removes a test-restore folder: the restored copy first, the marker last, so a folder that can't be removed whole
 * keeps its marker and the next check finds it. Only the restore folder and the marker are removed: any other
 * entry stops the removal. True when the folder is gone.
 */
export function removeRestoreFolder(dir: string): boolean {
  try {
    rmSync(join(dir, RESTORE_SUBDIR), { recursive: true, force: true });
    if (readdirSync(dir).some((name) => name !== RESTORE_MARKER)) return false;
    rmSync(join(dir, RESTORE_MARKER), { force: true });
    rmdirSync(dir);
    return true;
  } catch {
    return !existsSync(dir);
  }
}

export type InterruptOutcome = "removed" | "kept";

export interface RestoreGuard {
  /** Given to the Restic run that writes into the folder, so an interruption can stop it. */
  readonly control: ChildControl;
  /** True once a signal arrived: from then on the signal's cleanup owns the folder. */
  readonly interrupted: boolean;
  /** The normal end: removes the folder and the signal handlers. False when the folder could not be removed whole. */
  finish(): boolean;
  /**
   * What a signal does: stops the Restic process (the same signal, then SIGKILL, each with a bounded wait), removes
   * the folder only once that process is gone, keeps folder and marker (with a warning) otherwise, removes the
   * handlers, then ends the process by the signal. A second signal meanwhile joins the first one's cleanup.
   */
  interrupt(signal: InterruptSignal): Promise<InterruptOutcome>;
}

export interface GuardOptions {
  readonly graceMs?: number;
  readonly killMs?: number;
  /** Ends the process by the signal once the folder is handled. Default: raise it again with the handlers gone. */
  readonly raise?: (signal: InterruptSignal) => void;
  /** Where warnings go. Default: stderr. */
  readonly warn?: (message: string) => void;
  /** Called once the process given to `control` has started. */
  readonly onStart?: (child: ChildHandle) => void;
}

const warnStderr = (message: string) => {
  try {
    process.stderr.write(`${message}\n`);
  } catch {
    // no terminal any more (SIGHUP): the marker still tells the next check
  }
};

/** Guards a test-restore folder against SIGINT, SIGTERM and SIGHUP until `finish` (see RestoreGuard). */
export function guardRestoreFolder(dir: string, options: GuardOptions = {}): RestoreGuard {
  const warn = options.warn ?? warnStderr;
  const raise =
    options.raise ??
    ((signal: InterruptSignal) => {
      process.exitCode = 128 + SIGNAL_NUMBERS[signal]; // in case the signal does not end the process
      process.kill(process.pid, signal);
    });
  const control = new ChildControl(options.onStart);
  let interruption: Promise<InterruptOutcome> | null = null;
  const handlers = INTERRUPT_SIGNALS.map((signal) => {
    const handler = () => {
      void guard.interrupt(signal);
    };
    process.on(signal, handler);
    return [signal, handler] as const;
  });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    for (const [signal, handler] of handlers) process.off(signal, handler);
  };
  const kept = (why: string) =>
    warn(
      `Lares: ${why}, so the test-restore folder ${dir} was left in place with its marker. It may hold a decrypted copy of the vault: the next \`lares backup check\` removes it once nothing writes to it, or delete it yourself.`,
    );
  const guard: RestoreGuard = {
    control,
    get interrupted() {
      return interruption !== null;
    },
    finish() {
      if (interruption !== null) return false;
      try {
        return removeRestoreFolder(dir);
      } finally {
        release();
      }
    },
    interrupt(signal) {
      if (interruption !== null) return interruption;
      interruption = (async (): Promise<InterruptOutcome> => {
        let outcome: InterruptOutcome = "kept";
        try {
          const stopped = await control.stop(signal, options.graceMs ?? STOP_GRACE_MS, options.killMs ?? STOP_KILL_MS);
          if (stopped === "alive") kept(`the Restic process ${control.pid} did not end after SIGKILL`);
          else if (removeRestoreFolder(dir)) outcome = "removed";
          else kept("the test-restore folder could not be removed whole");
        } catch {
          kept("cleaning up after the interruption failed");
        } finally {
          release();
          raise(signal);
        }
        return outcome;
      })();
      return interruption;
    },
  };
  return guard;
}

/** Whether a process with this ID exists (a process of another user counts). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface Leftovers {
  /** Removed: Lares's marker for this host, this user's, well formed, and neither its check nor its Restic runs. */
  readonly removed: string[];
  /** Named like a test-restore folder, but not confirmed as Lares's own (no marker, or an unexpected marker or contents). */
  readonly unconfirmed: string[];
  /** Marked by another machine (a temporary folder they share): that machine's to judge. */
  readonly foreign: string[];
  /** Lares's own and its check is gone, but its Restic process still runs, or the folder could not be removed whole. */
  readonly kept: string[];
}

/** The folder's marker, if it is a small regular file of this user that parses as exactly Lares's marker. */
function readMarker(dir: string, uid: number | undefined): RestoreMarker | null {
  const path = join(dir, RESTORE_MARKER);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isFile() !== true || stat.size > MARKER_MAX_BYTES) return null;
  if (uid !== undefined && stat.uid !== uid) return null;
  return parseRestoreMarker(readFileSync(path, "utf8"));
}

/** Whether the folder looks as Lares leaves it: private, and holding only the marker and the restore folder. */
function restoreFolderShape(dir: string, stat: { mode: number }, uid: number | undefined): boolean {
  if (uid !== undefined && (stat.mode & 0o077) !== 0) return false; // made 0700 by makeTempDir
  for (const name of readdirSync(dir)) {
    if (name === RESTORE_MARKER) continue;
    if (name !== RESTORE_SUBDIR) return false;
    const inner = lstatSync(join(dir, name));
    if (!inner.isDirectory() || (uid !== undefined && inner.uid !== uid)) return false;
  }
  return true;
}

/**
 * Leftovers of interrupted test restores next to `current` (a folder just made by `makeTempDir`): siblings with
 * the same name prefix and random-suffix length. Other entries are never looked at, plain files and symlinks with
 * that name included. See the section comment for what is removed.
 */
export function sweepRestoreLeftovers(
  current: string,
  alive: (pid: number) => boolean = processAlive,
  host: string = hostname(),
): Leftovers {
  const found: Leftovers = { removed: [], unconfirmed: [], foreign: [], kept: [] };
  const name = basename(current);
  const suffix = 6; // mkdtemp's random part
  if (name.length <= suffix) return found;
  const prefix = name.slice(0, -suffix);
  const parent = dirname(current);
  const uid = process.getuid?.();
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return found;
  }
  for (const other of names) {
    if (other === name || other.length !== name.length || !other.startsWith(prefix)) continue;
    if (!/^[A-Za-z0-9]+$/.test(other.slice(prefix.length))) continue;
    const path = join(parent, other);
    try {
      const stat = lstatSync(path);
      if (!stat.isDirectory()) continue;
      if (uid !== undefined && stat.uid !== uid) continue; // another user's: not ours to judge
      const marker = readMarker(path, uid);
      if (marker === null) {
        found.unconfirmed.push(path);
        continue;
      }
      if (marker.host !== host) {
        found.foreign.push(path);
        continue;
      }
      if (alive(marker.pid)) continue; // a check still running
      if (marker.child !== undefined && alive(marker.child)) {
        found.kept.push(path);
        continue;
      }
      if (!restoreFolderShape(path, stat, uid)) {
        found.unconfirmed.push(path);
        continue;
      }
      (removeRestoreFolder(path) ? found.removed : found.kept).push(path);
    } catch {
      found.unconfirmed.push(path);
    }
  }
  return found;
}

/** The check's notes for what the sweep found. */
function leftoverNotes(leftovers: Leftovers, notes: Set<string>): void {
  const risk = "It may hold a decrypted copy of a vault";
  for (const path of leftovers.removed) notes.add(`Removed a folder left by an interrupted test restore: ${path}`);
  for (const path of leftovers.unconfirmed) {
    notes.add(
      `Left in place: ${path} looks like an earlier test-restore folder (perhaps from before v0.6.0), but Lares can't confirm it made it. ${risk}: check it and delete it yourself.`,
    );
  }
  for (const path of leftovers.foreign) {
    notes.add(
      `Left in place: ${path} is a test-restore folder of another machine sharing this temporary folder. ${risk}: check it and delete it yourself.`,
    );
  }
  for (const path of leftovers.kept) {
    notes.add(
      `Left in place: ${path} is a test-restore folder of an interrupted check, but its Restic process may still be running or the folder could not be removed whole. ${risk}: the next check tries again, or stop that process and delete it yourself.`,
    );
  }
}

/** Never settles: an interrupted check waits here for its signal handler to end the process. */
const untilSignalEnds = () => new Promise<never>(() => undefined);

/** Restores a snapshot into a private temporary folder and compares it with the vault. */
async function verifySnapshot(
  restic: Restic,
  target: BackupTarget,
  vault: Vault,
  snapshot: Snapshot,
  deps: BackupDeps,
  notes: Set<string>,
): Promise<StepFailure | { compared: number; changedSince: number }> {
  const temp = deps.makeTempDir();
  const marker: RestoreMarker = {
    pid: process.pid,
    host: hostname(),
    vault: vault.root,
    created: new Date(deps.now()).toISOString(),
  };
  // Restic's process ID joins the marker as soon as it starts: after a hard stop of this process, the next check
  // leaves the folder alone while that Restic still runs.
  const guard = guardRestoreFolder(temp, {
    onStart: (child) => writeRestoreMarker(temp, { ...marker, child: child.pid }),
  });
  try {
    writeRestoreMarker(temp, marker);
    leftoverNotes(sweepRestoreLeftovers(temp), notes);
    const into = join(temp, RESTORE_SUBDIR);
    const out = await restic.exec(target, ["restore", snapshot.id, "--target", into, "--quiet"], {
      control: guard.control,
    });
    if (guard.interrupted) return await untilSignalEnds();
    if (out === null || out.code !== 0) {
      return { step: "test restore", message: resticFailure(out, "Restic could not be run.") };
    }
    const live = readWholeTree(vault.root, deps.platform, deps.lstat);
    if (typeof live === "string") return { step: "test restore", message: live };
    const restored = readWholeTree(into, deps.platform);
    if (typeof restored === "string") return { step: "test restore", message: restored };
    const result = compareRestore(live, restored, snapshot.startMs);
    if (result.mismatches.length > 0) {
      const shown = result.mismatches.slice(0, 5).join(", ");
      const more = result.mismatches.length > 5 ? ` and ${result.mismatches.length - 5} more` : "";
      return { step: "test restore", message: `the restore differs from the vault: ${shown}${more}` };
    }
    return { compared: result.compared, changedSince: result.changedSince.length };
  } finally {
    if (!guard.interrupted && !guard.finish()) {
      notes.add(
        `Left in place: the test-restore folder ${temp} could not be removed whole. It may hold a decrypted copy of the vault: the next check tries again, or delete it yourself.`,
      );
    }
  }
}

interface TargetOutcome {
  readonly lines: string[];
  readonly change: TargetChange;
  readonly failed: boolean;
}

async function runTarget(
  restic: Restic,
  target: BackupTarget,
  vault: Vault,
  status: BackupStatus,
  deps: BackupDeps,
  mode: "run" | "check",
  notes: Set<string>,
): Promise<TargetOutcome> {
  const lines: string[] = [];
  const iso = () => new Date(deps.now()).toISOString();
  let openedId: string | null = null;
  let patch: Partial<TargetStatus> = {};
  const outcome = (failed: boolean): TargetOutcome => ({
    lines,
    failed,
    change: { target, repositoryId: openedId, patch },
  });
  const fail = (f: StepFailure): TargetOutcome => {
    lines.push(`✗ ${target.name}: ${f.step} failed: ${f.message}`);
    patch = { ...patch, lastError: { at: iso(), ...f } };
    return outcome(true);
  };

  // Which repository answers at this address: times recorded for another one don't count.
  let config = await restic.exec(target, ["cat", "config"], { timeoutMs: SHORT_MS });
  let passwordHint = "";
  if (config !== null && config.code !== 0 && config.code !== RESTIC_NO_REPOSITORY) {
    // A target set up before v0.6.0 keeps its password under the older, vault-name-only entry. It is only read,
    // never written: `lares backup init <target>` moves the password to the target's own entry.
    const own = restic.account(target);
    const older = legacyCredentialAccount(vault.name, target.name);
    restic.useAccount(target, older);
    const retry = await restic.exec(target, ["cat", "config"], { timeoutMs: SHORT_MS });
    if (retry?.code === 0) {
      config = retry;
      lines.push(
        `note: ${target.name} reads its password from the entry used before v0.6.0 (${older}). Run \`lares backup init ${target.name}\` once to give it its own entry (${own}).`,
      );
    } else {
      restic.useAccount(target, null);
      if (config.code === RESTIC_WRONG_PASSWORD || /password/i.test(config.stderr)) {
        passwordHint = ` Neither ${own} nor the older ${older} in the ${restic.storeLabel} opens it (another vault with the same name may have replaced the older one): run \`lares backup init ${target.name}\` with this repository's password.`;
      }
    }
  }
  const repositoryId = config?.code === 0 ? repositoryIdOf(config.stdout) : null;
  if (config === null || repositoryId === null) {
    const message = config === null ? "Restic could not be run or timed out." : resticFailure(config, "no output");
    return fail({ step: "open repository", message: `${message}${passwordHint}` });
  }
  openedId = repositoryId;
  const previous: TargetStatus | undefined = targetStatus(bindTargetStatus(status, target, repositoryId), target);

  let snapshot = await backupOnce(restic, target, vault, deps.platform);
  if (isFailure(snapshot)) return fail(snapshot);
  patch = { lastSuccess: iso(), lastSnapshot: snapshot.id };
  lines.push(`✓ ${target.name}: snapshot ${snapshot.id.slice(0, 8)}`);

  const maintain = mode === "run" && maintenanceDue(previous, deps.now());
  if (maintain) {
    const forget = await restic.exec(target, [
      "forget",
      "--tag",
      "lares",
      "--keep-daily",
      String(RETENTION.daily),
      "--keep-weekly",
      String(RETENTION.weekly),
      "--keep-monthly",
      String(RETENTION.monthly),
      "--prune",
      "--quiet",
    ]);
    if (forget === null || forget.code !== 0) {
      return fail({ step: "forget --prune", message: resticFailure(forget, "no output") });
    }
  }
  if (maintain || mode === "check") {
    const check = await restic.exec(target, ["check", `--read-data-subset=${CHECK_SUBSET}`, "--quiet"]);
    if (check === null || check.code !== 0) {
      return fail({ step: "restic check", message: resticFailure(check, "no output") });
    }
    lines.push(`✓ ${target.name}: repository check (${CHECK_SUBSET} of the data read)`);
  }
  if (maintain || mode === "check" || verifyDue(previous, deps.now())) {
    let verified = await verifySnapshot(restic, target, vault, snapshot, deps, notes);
    if ("step" in verified) {
      // A file renamed while the backup ran can look like a mismatch: back up once more and compare again.
      const again = await backupOnce(restic, target, vault, deps.platform);
      if (isFailure(again)) return fail(again);
      snapshot = again;
      patch = { lastSuccess: iso(), lastSnapshot: snapshot.id };
      verified = await verifySnapshot(restic, target, vault, snapshot, deps, notes);
    }
    if ("step" in verified) return fail(verified);
    patch = { ...patch, lastVerified: iso(), ...(maintain ? { lastMaintenance: iso() } : {}) };
    const skipped =
      verified.changedSince > 0 ? `; ${verified.changedSince} changed during the backup, not compared` : "";
    lines.push(`✓ ${target.name}: test restore matches the vault (${verified.compared} files${skipped})`);
  }
  return outcome(false);
}

async function runTargets(vaultArg: string, args: BackupArgs, deps: BackupDeps, mode: "run" | "check") {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  if (vault.targets.length === 0) {
    return { code: 2, out: noTargets(vault, "`lares backup init <name> --repository <repo>`") };
  }
  const targets = args.target === undefined ? vault.targets : vault.targets.filter((t) => t.name === args.target);
  if (targets.length === 0) return { code: 2, out: `No backup target named "${args.target}".` };
  const bin = await requireRestic(deps);
  if (typeof bin !== "string") {
    if (args.notify === true)
      await deps.notify("Lares backup", `Backup of ${vault.name} failed: Restic is not available.`);
    return bin;
  }
  // Only decides what is due; results are merged into the file as it is when each target finishes.
  const status = readStatus(vault.root) ?? EMPTY_STATUS;
  const restic = new Restic(deps, bin, vault);
  const lines: string[] = [];
  const failed: string[] = [];
  const notes = new Set<string>();
  for (const target of targets) {
    const outcome = await runTarget(restic, target, vault, status, deps, mode, notes);
    lines.push(...outcome.lines);
    const unrecorded = await recordStatus(vault.root, outcome.change);
    if (unrecorded !== null) lines.push(`✗ ${unrecorded}`);
    if (outcome.failed || unrecorded !== null) failed.push(target.name);
  }
  lines.push(...notes);
  if (failed.length > 0 && args.notify === true) {
    await deps.notify("Lares backup", `Backup of ${vault.name} failed for ${failed.join(", ")}. Run lares doctor.`);
  }
  return { code: failed.length > 0 ? 1 : 0, out: lines.join("\n") };
}

export function backupStatus(vaultArg: string, args: BackupArgs, deps: Pick<BackupDeps, "now">): CommandResult {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  const status = readStatus(vault.root);
  const findings = backupFindings(vault.config, status, deps.now());
  const code = findings.some((f) => f.severity === "error") ? 1 : 0;
  if (args.json === true) {
    return { code, out: JSON.stringify({ targets: vault.targets, status, findings }, null, 2) };
  }
  if (vault.config.ok && vault.config.mode === "external") {
    const by = vault.config.description === undefined ? "" : `, ${vault.config.description}`;
    return {
      code,
      out: [
        `mode: external (managed outside Lares${by}; confirmed ${vault.config.confirmed})`,
        "Lares can't see these backups and has not verified them.",
        ...findings.map((f) => `${f.severity.padEnd(7)}  ${f.code}  ${f.message}`),
      ].join("\n"),
    };
  }
  const lines = vault.targets.map((t) => {
    const s = targetStatus(status, t);
    return `${t.name}  ${t.repository}\n  last backup: ${s?.lastSuccess ?? "never"}   last verified restore: ${s?.lastVerified ?? "never"}`;
  });
  for (const f of findings) lines.push(`${f.severity.padEnd(7)}  ${f.code}  ${f.message}`);
  if (vault.mode !== undefined) lines.unshift(`mode: ${vault.mode}`);
  return { code, out: lines.length > 0 ? lines.join("\n") : "No backup target is configured." };
}

/** `lares backup none`: records the "no backup" choice once the owner has typed the phrase themselves. */
export async function backupNone(vaultArg: string, deps: BackupDeps): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  if (vault.mode === "none") return { code: 0, out: "This vault already records that it has no backup." };
  const date = new Date(deps.now()).toISOString().slice(0, 10);
  const planned = setBackupMode(vault.manifestText, "none", date);
  if (!planned.ok) return { code: 2, out: planned.message };
  const message = [
    `Without a backup, this machine is the only copy of ${vault.name}.`,
    "A lost, stolen or broken disk, or a mistaken delete, loses the vault for good.",
    "Lares will record this choice and doctor will keep warning about it.",
    "You can add a backup any time with `lares backup init <name> --repository <repo>`.",
  ].join("\n");
  if (!(await deps.confirmTyped(message, NO_BACKUP_PHRASE)))
    return { code: 2, out: "Not confirmed (the phrase must be typed in your own terminal). Nothing was changed." };
  writeFileSync(join(vault.root, MANIFEST_PATH), planned.text);
  return {
    code: 0,
    out: `Recorded: no backup (confirmed ${date}). \`lares doctor\` will warn that this machine is the only copy.`,
  };
}

/**
 * `lares backup external`: records that backups are made and managed outside Lares. The owner approves it in
 * chat and the agent runs this, so no terminal is needed (unlike `none`: an external backup is still a backup).
 * Lares can't see those backups: nothing here checks that they exist, and doctor keeps saying so.
 */
export async function backupExternal(
  vaultArg: string,
  args: BackupArgs,
  deps: Pick<BackupDeps, "now">,
): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  if (args.description !== undefined) {
    const problem = backupDescriptionProblem(args.description);
    if (problem !== null) return { code: 2, out: `The description ${problem}. Nothing was changed.` };
  }
  const external = vault.config.ok && vault.config.mode === "external" ? vault.config : null;
  if (external !== null && (args.description === undefined || args.description === external.description))
    return {
      code: 0,
      out: `This vault already records backups managed outside Lares (confirmed ${external.confirmed}). Pass --description <text> to change what it says.`,
    };
  if (vault.targets.length > 0) {
    return {
      code: 2,
      out: `Lares-managed backup targets are configured (${vault.targets.map((t) => t.name).join(", ")}), so this vault can't also record external backups. Remove them from ${MANIFEST_PATH} first if you mean to stop using Lares backups. Nothing was changed.`,
    };
  }
  // Re-confirming keeps the original date; a change of description is the same approval, stated again.
  const date = external?.confirmed ?? new Date(deps.now()).toISOString().slice(0, 10);
  const planned = setBackupMode(vault.manifestText, "external", date, args.description);
  if (!planned.ok) return { code: 2, out: planned.message };
  writeFileSync(join(vault.root, MANIFEST_PATH), planned.text);
  return {
    code: 0,
    out: [
      `Recorded: backups of ${vault.name} are managed outside Lares (confirmed ${date}).`,
      "Lares can't see them: it doesn't run them, check them or know whether they work, and `lares doctor` keeps a `backup.external` note saying so.",
      "Test a restore yourself now and then. `lares backup init <name> --repository <repo>` switches to Lares-managed backups at any time.",
    ].join("\n"),
  };
}

/** The scheduler definition for this machine's OS. */
export function scheduleFor(
  platform: Platform,
  input: Parameters<typeof launchdDefinition>[0],
  startDate: string,
): ScheduleDefinition {
  switch (platform) {
    case "darwin":
      return launchdDefinition(input);
    case "linux":
      return systemdDefinition(input);
    case "win32":
      return taskSchedulerDefinition(input, startDate);
  }
}

/** UTF-16LE with a byte-order mark, for Task Scheduler XML. */
export function utf16le(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes[2 + i * 2] = code & 0xff;
    bytes[3 + i * 2] = code >> 8;
  }
  return bytes;
}

const SCHEDULER: Record<Platform, SchedulerKind> = { darwin: "launchd", linux: "systemd", win32: "task-scheduler" };

/**
 * A folder as the file system names it: symlinks resolved and, where the system reports it, the case on disk.
 * The path as given when it can't be resolved (it doesn't exist).
 */
function canonicalFolder(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The key that tells apart the schedules of vaults with the same name: a hash of the vault's folder with symlinks
 * resolved, so two paths to one folder (an alias, a link in the home folder) share one schedule instead of each
 * writing its own daily job. Moving the vault gives it a new key; the schedule of the old place is reported by
 * `lares backup schedule`, never removed.
 */
export function scheduleKey(root: string, platform: Platform): string {
  const folder = canonicalFolder(root);
  return shortHash(platform === "win32" ? folder.toLowerCase() : folder, sha256);
}

/** Text of a scheduler file: Task Scheduler XML is UTF-16 with a byte-order mark. */
function readScheduleText(path: string): string {
  const bytes = readFileSync(path);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  return bytes.toString("utf8");
}

/** The folder a definition's first file runs in, or null when the file can't be read or names none. */
function runsFolder(path: string, platform: Platform): string | null {
  try {
    return scheduleWorkingDirectory(SCHEDULER[platform], readScheduleText(path));
  } catch {
    return null;
  }
}

/** Whether two paths are one existing folder (the same path, or the same folder through symlinks). */
function sameFolder(a: string, b: string, platform: Platform): boolean {
  const norm = (p: string) => (platform === "win32" ? p.toLowerCase() : p);
  if (norm(a) === norm(b)) return true;
  try {
    return norm(realpathSync.native(a)) === norm(realpathSync.native(b));
  } catch {
    return false;
  }
}

type Ownership =
  | { readonly kind: "absent" }
  | { readonly kind: "own" }
  /** Runs another folder (`folder`), or a file Lares can't read (`folder` null). */
  | { readonly kind: "other"; readonly path: string; readonly folder: string | null };

/** Whose definition is already at these paths: none, this vault's, or another's (never replaced). */
function ownership(paths: readonly string[], vaultRoot: string, platform: Platform): Ownership {
  if (!paths.some((p) => existsSync(p))) return { kind: "absent" };
  const first = paths[0] as string;
  const folder = runsFolder(first, platform);
  if (folder !== null && sameFolder(folder, vaultRoot, platform)) return { kind: "own" };
  return { kind: "other", path: existsSync(first) ? first : (paths.find((p) => existsSync(p)) as string), folder };
}

/** A definition of this vault name that sits at another name than the one being written. */
interface Sibling {
  readonly path: string;
  /** The key in its name; undefined for the name used before v0.6.0. */
  readonly key: string | undefined;
  readonly folder: string | null;
}

/** The definitions of this vault name in the scheduler folder, except the one at `skip`. Reads only; never changes one. */
function siblingDefinitions(dir: string, platform: Platform, vaultName: string, skip: string): Sibling[] {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  const found: Sibling[] = [];
  for (const name of names) {
    const parsed = scheduleFileKey(SCHEDULER[platform], vaultName, name);
    const path = join(dir, name);
    if (parsed !== null && path !== skip) found.push({ path, key: parsed.key, folder: runsFolder(path, platform) });
  }
  return found;
}

/**
 * `lares backup schedule`. Each vault's definition is named after the vault and a hash of its folder (symlinks
 * resolved), so vaults with the same name never share one (#10) and two paths to one folder share one. A
 * definition from before v0.6.0 (vault name only) that runs this vault is updated in place, so the vault never
 * ends up with two daily jobs. A file that runs another folder, or can't be read, is never replaced. Other
 * definitions of the same vault name are only reported: one that runs this vault again (it would back up twice),
 * and one whose folder no longer exists (the vault was moved; it fails every day). The owner removes them.
 */
export async function backupSchedule(vaultArg: string, args: BackupArgs, deps: BackupDeps): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  const at = parseTimeOfDay(args.at ?? "13:00");
  if (at === null) return { code: 2, out: "--at needs a time as HH:MM (24-hour)." };
  if (vault.targets.length === 0) {
    return { code: 2, out: noTargets(vault, "`lares backup init <name> --repository <repo>`") };
  }
  if (deps.platform === "linux") {
    const problem = systemdPathProblem(vault.root);
    if (problem !== null) {
      return {
        code: 2,
        out: `The vault folder ${JSON.stringify(vault.root)} can't be used in a systemd unit: ${problem}. Move or rename the folder, then run this again. Nothing was written.`,
      };
    }
  }
  const bin = await requireRestic(deps);
  if (typeof bin !== "string") return bin;
  const win = deps.platform === "win32";
  const shim = join(vault.root, ".lares", "bin", win ? "lares.cmd" : "lares");
  const pathDirs = [...new Set([...deps.pathDirs, dirname(bin)])];
  const startDate = new Date(deps.now()).toISOString().slice(0, 10);
  const input = { vaultName: vault.name, vault: vault.root, shim, pathDirs, ...at };
  const current = scheduleFor(deps.platform, { ...input, key: scheduleKey(vault.root, deps.platform) }, startDate);
  const older = scheduleFor(deps.platform, input, startDate);
  const base = win ? (deps.env["LOCALAPPDATA"] ?? join(deps.home, "AppData", "Local")) : deps.home;
  const pathsOf = (definition: ScheduleDefinition) =>
    definition.files.map((file) => join(base, ...file.path.split(/[\\/]/)));

  const currentOwner = ownership(pathsOf(current), vault.root, deps.platform);
  const olderOwner = ownership(pathsOf(older), vault.root, deps.platform);
  const notes: string[] = [];
  if (currentOwner.kind === "other") {
    const runs = currentOwner.folder === null ? "can't be read" : `runs ${currentOwner.folder}`;
    return {
      code: 1,
      out: `A schedule already exists at ${currentOwner.path} and ${runs}, not this vault (${vault.root}). Lares doesn't replace it. If it is no longer used, remove it yourself, then run this again. Nothing was written.`,
    };
  }
  // A pre-v0.6.0 definition of this same vault is updated where it is (one daily job), unless the new one exists.
  const definition = olderOwner.kind === "own" && currentOwner.kind === "absent" ? older : current;
  if (definition === older) notes.push("Updated the schedule written before v0.6.0 in place; it keeps its name.");
  // Other definitions of this vault name are reported, never changed: they may run this vault again (two daily
  // jobs), or a folder that is gone (the vault was moved), or another vault that has the same name.
  const written: string[] = [];
  const paths = pathsOf(definition);
  const first = paths[0] as string;
  for (const sibling of siblingDefinitions(dirname(first), deps.platform, vault.name, first)) {
    const siblingInput = sibling.key === undefined ? input : { ...input, key: sibling.key };
    const removal = scheduleFor(deps.platform, siblingInput, startDate).deactivate;
    const era = sibling.key === undefined ? " (the name used before v0.6.0)" : "";
    if (sibling.folder === null) {
      notes.push(`Left unchanged: ${sibling.path}${era}: it can't be read, so Lares can't tell which vault it runs.`);
    } else if (sameFolder(sibling.folder, vault.root, deps.platform)) {
      notes.push(
        `${sibling.path}${era} also runs this vault, so it may back up twice a day. Remove it with:`,
        `  ${removal}`,
      );
    } else if (!existsSync(sibling.folder)) {
      notes.push(
        `${sibling.path}${era} runs ${sibling.folder}, which no longer exists (was the vault moved?), so it fails every day. Left unchanged; if it is no longer used, remove it with:`,
        `  ${removal}`,
      );
    } else if (sibling.key === undefined) {
      notes.push(`Left unchanged: ${sibling.path}${era}: it runs another vault folder (${sibling.folder}).`);
    }
  }

  for (const [i, file] of definition.files.entries()) {
    const path = paths[i] as string;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, win ? utf16le(file.text) : file.text);
    written.push(path);
  }
  return {
    code: 0,
    out: [
      `Wrote the daily backup schedule (${String(at.hour).padStart(2, "0")}:${String(at.minute).padStart(2, "0")}):`,
      ...written.map((p) => `  ${p}`),
      ...notes,
      "",
      "Activate it (Lares doesn't run this for you):",
      `  ${definition.activate}`,
      "Remove it later with:",
      `  ${definition.deactivate}`,
    ].join("\n"),
  };
}

export async function backup(
  vaultArg: string,
  args: BackupArgs,
  deps: BackupDeps,
  cwd: string,
): Promise<CommandResult> {
  switch (args.sub) {
    case "init":
      return backupInit(vaultArg, args, deps, cwd);
    case "run":
      return runTargets(vaultArg, args, deps, "run");
    case "check":
      return runTargets(vaultArg, args, deps, "check");
    case "status":
      return backupStatus(vaultArg, args, deps);
    case "schedule":
      return backupSchedule(vaultArg, args, deps);
    case "none":
      return backupNone(vaultArg, deps);
    case "external":
      return backupExternal(vaultArg, args, deps);
    default:
      return { code: 2, out: BACKUP_USAGE };
  }
}
