/**
 * Backups (ADR 0004, LARES-032): pure rules behind `lares backup` and the backup part of `lares doctor`.
 * Restic does the work; this module holds the configuration, the status file, the freshness rules, the
 * exclusions and the restore comparison. Times are passed in as epoch milliseconds (no wall clock here).
 * Policy and mechanics: docs/operations/backup.md.
 */
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import { BUILD_OUTPUT_DIRS, type Sha256 } from "./lock.ts";
import { normalizeText } from "./text.ts";

export const BACKUP_STATUS_PATH = ".lares/state/backup-status.json";
/** The oldest Restic release the backup commands are tested with (CI pins this release). */
export const MIN_RESTIC_VERSION = "0.20.0";
/** Retention for the monthly `forget --prune`. */
export const RETENTION = { daily: 7, weekly: 8, monthly: 24 } as const;
export const BACKUP_THRESHOLDS = {
  /** A last successful backup older than this is a warning. */
  warnDays: 3,
  /** A last successful backup older than this is an error. */
  failDays: 14,
  /** `lares backup run` prunes, checks and test-restores when the last time is older than this. */
  maintenanceDays: 30,
  /** A last verified restore older than this is a warning (one maintenance cycle missed). */
  verifyWarnDays: 45,
} as const;
/** `restic check --read-data-subset` during maintenance. */
export const CHECK_SUBSET = "5%";

/** Vault-relative paths never backed up. `anchored` paths are at the vault root; others match any folder. */
export const BACKUP_EXCLUDES = [
  { path: "derived", anchored: true },
  { path: "workspaces", anchored: true },
  { path: ".lares/state", anchored: true },
  // Desktop build output: rebuilt from source after a restore.
  ...BUILD_OUTPUT_DIRS.map((path) => ({ path, anchored: true })),
  { path: "node_modules", anchored: false },
];

const DAY_MS = 86_400_000;
const TARGET_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface BackupTarget {
  readonly name: string;
  /** A Restic repository location (local path, `sftp:`, `rclone:`, `s3:`, …). */
  readonly repository: string;
}

/**
 * The owner's backup choice (ADR 0020), recorded in manifest.yaml as `backup.mode`:
 * - `offsite`: encrypted Restic backups, at least one of them off this machine (the recommended choice);
 * - `local`: encrypted Restic backups to a local or external disk only;
 * - `none`: no backup, confirmed by typing a phrase (`lares backup none`); `backup.confirmed` holds the date.
 * - `external`: backups made and managed outside Lares (another tool, the OS, a service), approved by the owner
 *   in chat (`lares backup external`). `backup.confirmed` holds the date; `backup.description` optionally says
 *   what does the backing up. Lares can't see these backups, so it never claims they exist or work.
 * A vault from before the choice existed has no mode and behaves as before.
 */
export const BACKUP_MODES = ["offsite", "local", "none", "external"] as const;
export type BackupMode = (typeof BACKUP_MODES)[number];

/** What the owner types to confirm that this machine holds the only copy of the vault. */
export const NO_BACKUP_PHRASE = "this machine is the only copy";

/** The longest `backup.description` of an external backup. */
export const BACKUP_DESCRIPTION_MAX = 120;

/**
 * Why a description of an external backup can't be stored, or null. It lives in manifest.yaml, which is committed:
 * one short plain line that names the tool or service, never an address with a credential in it.
 */
export function backupDescriptionProblem(description: string): string | null {
  if (description.trim() === "") return "is empty";
  if (description !== description.trim()) return "has spaces at its start or end";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(description)) return "must be a single line of plain text";
  if (description.length > BACKUP_DESCRIPTION_MAX) return `is longer than ${BACKUP_DESCRIPTION_MAX} characters`;
  if (/[a-z][a-z0-9+.-]*:\/\/[^\s/?#]*@/i.test(description) || /\bpassword\s*[:=]/i.test(description))
    return "looks like it holds a password, token or an address with a sign-in: name the tool or service only";
  return null;
}

export type BackupConfigResult =
  | {
      readonly ok: true;
      readonly targets: readonly BackupTarget[];
      readonly mode?: BackupMode;
      /** With `mode: none` or `external`: the date the owner confirmed it (YYYY-MM-DD). */
      readonly confirmed?: string;
      /** With `mode: external`: what makes the backups (optional, free text). */
      readonly description?: string;
    }
  | { readonly ok: false; readonly message: string };

const REMOTE_BACKEND = /^(sftp|rest|s3|b2|azure|gs|swift|rclone):/;

/** A Restic repository reached over the network (`sftp:`, `s3:`, `rclone:`, …) rather than a local path. */
export function isRemoteRepository(repository: string): boolean {
  return REMOTE_BACKEND.test(repository);
}

/**
 * Why a repository address carries a credential, or null. A password or token in the address would be stored in
 * manifest.yaml and committed. Plain SSH user names (`sftp:user@host:/path`, `sftp://user@host/path`) are fine;
 * any user or password in an HTTP(S) address (`rest:`, `s3:`, `swift:`), a password in an `sftp://` address and
 * inline rclone parameters (`rclone::s3,secret_access_key=…:`) are not.
 */
export function inlineCredential(repository: string): string | null {
  const http = /^(?:rest|s3|swift):https?:\/\/(.*)$/.exec(repository);
  const sftp = /^sftp:\/\/(.*)$/.exec(repository);
  const rest = http?.[1] ?? sftp?.[1];
  if (rest !== undefined) {
    // The authority ends at the first /, ? or #; user information is what comes before its last @.
    const authority = /^[^/?#]*/.exec(rest)?.[0] ?? "";
    const at = authority.lastIndexOf("@");
    if (at < 0) return null;
    const userinfo = authority.slice(0, at);
    if (userinfo.includes(":")) return "it has a password or token in it";
    return http !== null && userinfo !== "" ? "it has a user name or token in it" : null;
  }
  if (repository.startsWith("rclone:") && /[,:][^,:=/]+=/.test(repository.slice("rclone:".length)))
    return "it has inline rclone parameters (keys or secrets) in it";
  return null;
}

/** What to do instead of an inline credential (docs/operations/backup.md, "Remote targets"). */
export const BACKEND_AUTH_HINT =
  "Keep the address plain and configure the backend's sign-in outside the vault: SSH keys and ~/.ssh/config for sftp, `rclone config` for rclone remotes, the provider's own environment variables or credentials file for s3, b2, azure and gs.";

/** The `backup:` section of manifest.yaml. A missing section means no targets. */
export function parseBackupConfig(manifest: Readonly<Record<string, unknown>> | null): BackupConfigResult {
  const section = manifest?.["backup"];
  if (section === undefined || section === null) return { ok: true, targets: [] };
  if (typeof section !== "object" || Array.isArray(section)) return { ok: false, message: "backup must be a mapping" };
  const mode = (section as Record<string, unknown>)["mode"];
  const confirmed = (section as Record<string, unknown>)["confirmed"];
  const description = (section as Record<string, unknown>)["description"];
  if (mode !== undefined && !(BACKUP_MODES as readonly unknown[]).includes(mode))
    return { ok: false, message: `backup.mode must be one of ${BACKUP_MODES.join(", ")}` };
  const dated = mode === "none" || mode === "external";
  if (dated && (typeof confirmed !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(confirmed)))
    return {
      ok: false,
      message: `backup.mode ${mode} needs the date it was confirmed (backup.confirmed); record it with \`lares backup ${mode}\``,
    };
  if (!dated && confirmed !== undefined)
    return { ok: false, message: "backup.confirmed belongs only to backup.mode none or external" };
  if (mode !== "external" && description !== undefined)
    return { ok: false, message: "backup.description belongs only to backup.mode external" };
  if (description !== undefined) {
    const problem = typeof description === "string" ? backupDescriptionProblem(description) : "must be text";
    if (problem !== null) return { ok: false, message: `backup.description ${problem}` };
  }
  const choice = {
    ...(mode === undefined ? {} : { mode: mode as BackupMode }),
    ...(dated ? { confirmed: confirmed as string } : {}),
    ...(typeof description === "string" ? { description } : {}),
  };
  const raw = (section as Record<string, unknown>)["targets"];
  if (raw === undefined) return { ok: true, targets: [], ...choice };
  if (!Array.isArray(raw)) return { ok: false, message: "backup.targets must be a list" };
  const targets: BackupTarget[] = [];
  for (const item of raw) {
    const name = (item as Record<string, unknown> | null)?.["name"];
    const repository = (item as Record<string, unknown> | null)?.["repository"];
    if (typeof name !== "string" || !TARGET_NAME.test(name)) {
      return { ok: false, message: "Each backup target needs a name in lowercase-with-dashes" };
    }
    if (typeof repository !== "string" || repository.trim() === "") {
      return { ok: false, message: `Backup target "${name}" needs a repository` };
    }
    if (targets.some((t) => t.name === name)) return { ok: false, message: `Duplicate backup target "${name}"` };
    const credential = inlineCredential(repository);
    if (credential !== null)
      return {
        ok: false,
        message: `The repository of backup target "${name}" can't be stored in manifest.yaml: ${credential}. Remove it, change that password or token (it may already be in Git history), then ${BACKEND_AUTH_HINT.charAt(0).toLowerCase()}${BACKEND_AUTH_HINT.slice(1)}`,
      };
    targets.push({ name, repository });
  }
  if (dated && targets.length > 0)
    return { ok: false, message: `backup.mode is ${mode}, but targets are listed: remove one or the other` };
  return { ok: true, targets, ...choice };
}

export function isTargetName(name: string): boolean {
  return TARGET_NAME.test(name);
}

/** Adds a target to manifest.yaml's text, keeping its comments and layout. */
export function addBackupTarget(
  manifestText: string,
  target: BackupTarget,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string } {
  const doc = parseDocument(normalizeText(manifestText), { schema: "core", uniqueKeys: true });
  if (doc.errors.length > 0 || !isMap(doc.contents)) return { ok: false, message: "manifest.yaml can't be read" };
  const current = parseBackupConfig(doc.toJS() as Record<string, unknown>);
  if (!current.ok) return current;
  if (current.targets.some((t) => t.name === target.name)) {
    return { ok: false, message: `A backup target named "${target.name}" already exists` };
  }
  const root = doc.contents as YAMLMap;
  if (!isMap(root.get("backup", true))) root.set("backup", doc.createNode({ targets: [] }));
  const backup = root.get("backup", true);
  if (!isMap(backup)) return { ok: false, message: "backup must be a mapping" };
  // A first target ends a recorded "no backup" choice; an off-machine target upgrades a local-only one.
  const remote = isRemoteRepository(target.repository);
  // The first Restic target also ends an "external" record: Lares now makes (and verifies) the backups itself.
  if (current.mode === "none" || current.mode === "external") {
    backup.delete("confirmed");
    backup.delete("description");
    backup.set("mode", remote ? "offsite" : "local");
  } else if (current.mode === "local" && remote) backup.set("mode", "offsite");
  if (!isSeq(backup.get("targets", true))) backup.set("targets", doc.createNode([]));
  const list = backup.get("targets", true);
  if (!isSeq(list)) return { ok: false, message: "backup.targets must be a list" };
  list.add(doc.createNode({ name: target.name, repository: target.repository }));
  return { ok: true, text: doc.toString({ lineWidth: 0 }) };
}

/**
 * Sets `backup.mode` in manifest.yaml's text (keeping comments), with the confirmation date for `none` and
 * `external` and, for `external`, an optional description. Switching to any other mode removes both.
 * Without `description`, an external record keeps the description it has.
 */
export function setBackupMode(
  manifestText: string,
  mode: BackupMode,
  confirmed?: string,
  description?: string,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string } {
  const doc = parseDocument(normalizeText(manifestText), { schema: "core", uniqueKeys: true });
  if (doc.errors.length > 0 || !isMap(doc.contents)) return { ok: false, message: "manifest.yaml can't be read" };
  const current = parseBackupConfig(doc.toJS() as Record<string, unknown>);
  if (!current.ok) return current;
  const dated = mode === "none" || mode === "external";
  if (dated && current.targets.length > 0)
    return {
      ok: false,
      message: `Backup targets are configured (${current.targets.map((t) => t.name).join(", ")}). Remove them from manifest.yaml first.`,
    };
  if (dated && (confirmed === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(confirmed)))
    return { ok: false, message: `A confirmation date is needed for mode ${mode}` };
  if (description !== undefined) {
    if (mode !== "external") return { ok: false, message: "A description belongs only to mode external" };
    const problem = backupDescriptionProblem(description);
    if (problem !== null) return { ok: false, message: `The description ${problem}` };
  }
  const root = doc.contents as YAMLMap;
  if (!isMap(root.get("backup", true))) root.set("backup", doc.createNode({}));
  const backup = root.get("backup", true);
  if (!isMap(backup)) return { ok: false, message: "backup must be a mapping" };
  backup.set("mode", mode);
  if (dated) backup.set("confirmed", confirmed);
  else backup.delete("confirmed");
  if (mode !== "external") backup.delete("description");
  else if (description !== undefined) backup.set("description", description);
  return { ok: true, text: doc.toString({ lineWidth: 0 }) };
}

/**
 * An identifier of the text: the first 128 bits of its SHA-256, as 32 hex digits. It tells apart the credential
 * entries and scheduler definitions of vaults that share a name (see `credentialAccount`), and is long enough that
 * a different repository address or folder can't be made to land on the same name (an 8-digit hash could be:
 * 32 bits, and not collision-resistant). Not a secret. Pure: the edge supplies the SHA-256 (SEC-010).
 */
export function shortHash(text: string, sha256: Sha256): string {
  return sha256(text).slice(0, 32);
}

/**
 * The credential-store account that holds a target's Restic password: `lares/<vault>/<target>/<hash>`, where the
 * hash is of the repository address in manifest.yaml. The password belongs to the repository, so two vaults
 * with the same name and target name but different repositories never share (or replace) an entry, and the
 * entry doesn't depend on where the vault folder is. Since v0.6.0.
 */
export function credentialAccount(vaultName: string, target: string, repository: string, sha256: Sha256): string {
  return `${legacyCredentialAccount(vaultName, target)}/${shortHash(repository, sha256)}`;
}

/**
 * The account used before v0.6.0: `lares/<vault>/<target>`, shared by every vault with the same name. Only read
 * (as a fallback for targets set up before then), never written.
 */
export function legacyCredentialAccount(vaultName: string, target: string): string {
  return `lares/${vaultName}/${target}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Status file (.lares/state/backup-status.json): written by every run, read by `doctor` without network access.

export interface TargetStatus {
  /** The repository address these times are about. Times recorded for another address don't count. */
  readonly repository?: string;
  /** Restic's repository ID (`restic cat config`): a repository created again at the same address starts over. */
  readonly repositoryId?: string;
  /** ISO time of the last successful backup. */
  readonly lastSuccess?: string;
  readonly lastSnapshot?: string;
  /** The last failure (backup, maintenance or verification), cleared by nothing: compare times. */
  readonly lastError?: { readonly at: string; readonly step: string; readonly message: string };
  /** ISO time of the last test restore that matched the vault. */
  readonly lastVerified?: string;
  /** ISO time of the last `forget --prune` and `check`. */
  readonly lastMaintenance?: string;
}

export interface BackupStatus {
  readonly version: 1;
  readonly targets: Readonly<Record<string, TargetStatus>>;
}

export const EMPTY_STATUS: BackupStatus = { version: 1, targets: {} };

const isIso = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** Parses the status file; a missing file is an empty status, an unreadable one is null. */
export function parseBackupStatus(text: string | null): BackupStatus | null {
  if (text === null) return EMPTY_STATUS;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const obj = raw as { version?: unknown; targets?: unknown } | null;
  if (obj === null || typeof obj !== "object" || obj.version !== 1) return null;
  if (obj.targets === null || typeof obj.targets !== "object" || Array.isArray(obj.targets)) return null;
  const targets: Record<string, TargetStatus> = {};
  for (const [name, value] of Object.entries(obj.targets as Record<string, unknown>)) {
    if (value === null || typeof value !== "object") return null;
    const v = value as Record<string, unknown>;
    for (const key of ["lastSuccess", "lastVerified", "lastMaintenance"]) {
      if (v[key] !== undefined && !isIso(v[key])) return null;
    }
    for (const key of ["repository", "repositoryId", "lastSnapshot"]) {
      if (v[key] !== undefined && typeof v[key] !== "string") return null;
    }
    const error = v["lastError"] as Record<string, unknown> | undefined;
    if (
      error !== undefined &&
      (error === null ||
        !isIso(error["at"]) ||
        typeof error["step"] !== "string" ||
        typeof error["message"] !== "string")
    ) {
      return null;
    }
    targets[name] = v as TargetStatus;
  }
  return { version: 1, targets };
}

export function updateTargetStatus(status: BackupStatus, target: string, change: Partial<TargetStatus>): BackupStatus {
  return { version: 1, targets: { ...status.targets, [target]: { ...status.targets[target], ...change } } };
}

/**
 * A target's recorded times, only if they are about the repository the manifest names now. Times from before this
 * check (no recorded repository) or from another address don't count: that target starts unverified.
 */
export function targetStatus(status: BackupStatus | null, target: BackupTarget): TargetStatus | undefined {
  const s = status?.targets[target.name];
  return s !== undefined && s.repository === target.repository ? s : undefined;
}

/**
 * Binds a target's status to the repository Restic just opened. A new address or a different repository ID
 * (a repository created again, or another one under the old name) drops the old times, so it starts unverified.
 */
export function bindTargetStatus(status: BackupStatus, target: BackupTarget, repositoryId: string): BackupStatus {
  const s = targetStatus(status, target);
  if (s !== undefined && s.repositoryId === repositoryId) return status;
  return {
    version: 1,
    targets: { ...status.targets, [target.name]: { repository: target.repository, repositoryId } },
  };
}

export function serializeBackupStatus(status: BackupStatus): string {
  return `${JSON.stringify(status, null, 2)}\n`;
}

const olderThan = (iso: string | undefined, days: number, nowMs: number) =>
  iso === undefined || nowMs - Date.parse(iso) > days * DAY_MS;

/** Prune, check and a test restore are due (monthly, or never done). */
export function maintenanceDue(status: TargetStatus | undefined, nowMs: number): boolean {
  return olderThan(status?.lastMaintenance, BACKUP_THRESHOLDS.maintenanceDays, nowMs);
}
export function verifyDue(status: TargetStatus | undefined, nowMs: number): boolean {
  return olderThan(status?.lastVerified, BACKUP_THRESHOLDS.maintenanceDays, nowMs);
}

// ---------------------------------------------------------------------------------------------------------------
// Doctor findings. Codes are stable; never rename or reuse one.

export const BACKUP_CODES = {
  "backup.unconfigured": "No backup target is configured (warning)",
  "backup.config-invalid": "The backup section of manifest.yaml is invalid",
  "backup.status-invalid": ".lares/state/backup-status.json can't be read",
  "backup.missing": "A target has no successful backup",
  "backup.stale": "A target's last successful backup is old (warning after 3 days, error after 14)",
  "backup.unverified": "A target has no test restore that matched the vault (error), or none recently (warning)",
  "backup.failing": "The last backup, maintenance or verification of a target failed (warning)",
  "backup.none": "The owner chose no backup: this machine is the only copy (a warning that stays)",
  "backup.external": "Backups are managed outside Lares, so Lares can't verify them",
} as const;

export type BackupCode = keyof typeof BACKUP_CODES;

export interface BackupFinding {
  readonly code: BackupCode;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  /** The target the finding is about. */
  readonly target?: string;
}

const days = (ms: number) => Math.floor(ms / DAY_MS);

/** Backup findings from the configuration and the status file. No network, no passwords. */
export function backupFindings(
  config: BackupConfigResult,
  status: BackupStatus | null,
  nowMs: number,
): BackupFinding[] {
  if (!config.ok) return [{ code: "backup.config-invalid", severity: "error", message: config.message }];
  if (config.mode === "none") {
    return [
      {
        code: "backup.none",
        severity: "warning",
        message: `No backups, by choice (confirmed ${config.confirmed}): this machine is the only copy of the vault. A lost or broken disk loses everything. Add a backup any time with \`lares backup init\`.`,
      },
    ];
  }
  if (config.mode === "external") {
    const by = config.description === undefined ? "" : ` (${config.description})`;
    return [
      {
        code: "backup.external",
        severity: "info",
        message: `Backups are managed outside Lares${by}, as confirmed on ${config.confirmed}. Lares can't see them: it doesn't know whether they run, how recent they are or whether a restore works. Test a restore yourself now and then. \`lares backup init\` switches to Lares-managed backups.`,
      },
    ];
  }
  if (config.targets.length === 0) {
    return [
      {
        code: "backup.unconfigured",
        severity: "warning",
        message: "No backup target is configured. Add one with `lares backup init` before adding real data.",
      },
    ];
  }
  if (status === null) {
    return [
      {
        code: "backup.status-invalid",
        severity: "error",
        message: `${BACKUP_STATUS_PATH} can't be read. Run \`lares backup run\` to rewrite it.`,
      },
    ];
  }
  const findings: BackupFinding[] = [];
  for (const target of config.targets) {
    const { name } = target;
    const s = targetStatus(status, target);
    if (s?.lastSuccess === undefined) {
      findings.push({
        code: "backup.missing",
        severity: "error",
        target: name,
        message: `No successful backup to "${name}" on this machine. Run \`lares backup run\`.`,
      });
    } else {
      const age = nowMs - Date.parse(s.lastSuccess);
      if (age > BACKUP_THRESHOLDS.warnDays * DAY_MS) {
        const error = age > BACKUP_THRESHOLDS.failDays * DAY_MS;
        findings.push({
          code: "backup.stale",
          severity: error ? "error" : "warning",
          target: name,
          message: `The last backup to "${name}" is ${days(age)} days old. Check the schedule and run \`lares backup run\`.`,
        });
      }
    }
    if (s?.lastSuccess !== undefined) {
      if (s.lastVerified === undefined) {
        findings.push({
          code: "backup.unverified",
          severity: "error",
          target: name,
          message: `No test restore from "${name}" has matched the vault yet; a backup without a verified restore doesn't count. Run \`lares backup check ${name}\`.`,
        });
      } else if (nowMs - Date.parse(s.lastVerified) > BACKUP_THRESHOLDS.verifyWarnDays * DAY_MS) {
        findings.push({
          code: "backup.unverified",
          severity: "warning",
          target: name,
          message: `The last verified restore from "${name}" is ${days(nowMs - Date.parse(s.lastVerified))} days old. Run \`lares backup check ${name}\`.`,
        });
      }
    }
    const error = s?.lastError;
    if (error !== undefined && (s?.lastSuccess === undefined || Date.parse(error.at) >= Date.parse(s.lastSuccess))) {
      findings.push({
        code: "backup.failing",
        severity: "warning",
        target: name,
        message: `The last ${error.step} for "${name}" failed: ${error.message}`,
      });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------------------------
// Exclusions and the restore comparison.

/** Is a vault-relative path (forward slashes) excluded from backups? */
export function isBackupExcluded(path: string): boolean {
  const parts = path.split("/");
  return BACKUP_EXCLUDES.some((e) =>
    e.anchored ? path === e.path || path.startsWith(`${e.path}/`) : parts.includes(e.path),
  );
}

/** Restic `--exclude` arguments for a vault at an absolute path (`sep` is the platform separator). */
export function resticExcludeArgs(vault: string, sep: "/" | "\\"): string[] {
  const root = vault.endsWith(sep) ? vault.slice(0, -1) : vault;
  return BACKUP_EXCLUDES.flatMap((e) => ["--exclude", e.anchored ? [root, ...e.path.split("/")].join(sep) : e.path]);
}

export type TreeEntry =
  | { readonly kind: "file"; readonly digest: string; readonly executable: boolean; readonly mtimeMs: number }
  | { readonly kind: "symlink"; readonly target: string; readonly mtimeMs: number };

export interface RestoreComparison {
  /** Paths whose restored copy is missing or differs, although the vault copy predates the snapshot. */
  readonly mismatches: readonly string[];
  /** Paths that differ because the vault changed after the snapshot started (not a failure). */
  readonly changedSince: readonly string[];
  /** Restored paths no longer in the vault (deleted after the snapshot; not a failure). */
  readonly extra: readonly string[];
  readonly compared: number;
}

const sameEntry = (a: TreeEntry, b: TreeEntry) =>
  a.kind === "file" && b.kind === "file"
    ? a.digest === b.digest && a.executable === b.executable
    : a.kind === "symlink" && b.kind === "symlink" && a.target === b.target;

/**
 * Compares the vault with a restore of a snapshot taken at `snapshotStartMs`. A vault file changed after the
 * snapshot started can't be compared and is reported apart, so that a backup made while the user or an agent
 * is working is still verified. Excluded paths are ignored on both sides.
 */
export function compareRestore(
  vault: ReadonlyMap<string, TreeEntry>,
  restored: ReadonlyMap<string, TreeEntry>,
  snapshotStartMs: number,
): RestoreComparison {
  const mismatches: string[] = [];
  const changedSince: string[] = [];
  const extra: string[] = [];
  let compared = 0;
  for (const [path, entry] of [...vault].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (isBackupExcluded(path)) continue;
    compared++;
    const copy = restored.get(path);
    if (copy !== undefined && sameEntry(entry, copy)) continue;
    (entry.mtimeMs >= snapshotStartMs ? changedSince : mismatches).push(path);
  }
  for (const path of [...restored.keys()].sort()) {
    if (!isBackupExcluded(path) && !vault.has(path)) extra.push(path);
  }
  return { mismatches, changedSince, extra, compared };
}
