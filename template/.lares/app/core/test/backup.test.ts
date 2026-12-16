import { describe, expect, test } from "bun:test";
import {
  addBackupTarget,
  BACKUP_CODES,
  BACKUP_DESCRIPTION_MAX,
  backupDescriptionProblem,
  backupFindings,
  bindTargetStatus,
  compareRestore,
  credentialAccount,
  EMPTY_STATUS,
  inlineCredential,
  isBackupExcluded,
  launchdDefinition,
  maintenanceDue,
  parseBackupConfig,
  parseBackupStatus,
  parseTimeOfDay,
  parseYamlMapping,
  resticExcludeArgs,
  type ScheduleInput,
  serializeBackupStatus,
  setBackupMode,
  systemdDefinition,
  type TreeEntry,
  targetStatus,
  taskSchedulerDefinition,
  updateTargetStatus,
  verifyDue,
} from "../src/index.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);
const iso = (ms: number) => new Date(ms).toISOString();
const TARGETS = { ok: true as const, targets: [{ name: "usb", repository: "/backup/usb" }] };
const codes = (f: { code: string; severity: string }[]) => f.map((x) => `${x.severity}:${x.code}`);

describe("backup configuration", () => {
  test("a missing section means no targets; names, repositories and duplicates are validated", () => {
    expect(parseBackupConfig(null)).toEqual({ ok: true, targets: [] });
    expect(parseBackupConfig({ backup: {} })).toEqual({ ok: true, targets: [] });
    expect(parseBackupConfig({ backup: { targets: [{ name: "usb", repository: "/r" }] } })).toEqual({
      ok: true,
      targets: [{ name: "usb", repository: "/r" }],
    });
    expect(parseBackupConfig({ backup: { targets: [{ name: "USB", repository: "/r" }] } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { targets: [{ name: "usb", repository: " " }] } }).ok).toBe(false);
    expect(
      parseBackupConfig({
        backup: {
          targets: [
            { name: "a", repository: "/r" },
            { name: "a", repository: "/s" },
          ],
        },
      }).ok,
    ).toBe(false);
    expect(parseBackupConfig({ backup: { targets: "x" } }).ok).toBe(false);
  });

  test("addBackupTarget keeps comments and appends to an existing list", () => {
    const text = "# my vault\nlares: 0.0.0 # pinned\nvault:\n  name: brain\n";
    const first = addBackupTarget(text, { name: "usb", repository: "/Volumes/usb/brain" });
    if (!first.ok) throw new Error(first.message);
    expect(first.text).toContain("# my vault");
    expect(first.text).toContain("# pinned");
    const second = addBackupTarget(first.text, { name: "cloud", repository: "rclone:remote:brain" });
    if (!second.ok) throw new Error(second.message);
    const parsed = parseYamlMapping(second.text);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parseBackupConfig(parsed.value)).toEqual({
      ok: true,
      targets: [
        { name: "usb", repository: "/Volumes/usb/brain" },
        { name: "cloud", repository: "rclone:remote:brain" },
      ],
    });
    expect(addBackupTarget(second.text, { name: "usb", repository: "/x" }).ok).toBe(false);
  });

  test("credential accounts name the vault and the target", () => {
    expect(credentialAccount("brain", "usb")).toBe("lares/brain/usb");
  });
});

describe("status file", () => {
  test("missing is empty, malformed is null, round trip", () => {
    expect(parseBackupStatus(null)).toEqual(EMPTY_STATUS);
    expect(parseBackupStatus("{")).toBeNull();
    expect(parseBackupStatus('{"version":2,"targets":{}}')).toBeNull();
    expect(parseBackupStatus('{"version":1,"targets":{"usb":{"lastSuccess":"yesterday"}}}')).toBeNull();
    const status = updateTargetStatus(EMPTY_STATUS, "usb", { lastSuccess: iso(NOW), lastSnapshot: "abc" });
    expect(parseBackupStatus(serializeBackupStatus(status))).toEqual(status);
  });

  test("maintenance and verification are due monthly, or when never done", () => {
    expect(maintenanceDue(undefined, NOW)).toBe(true);
    expect(maintenanceDue({ lastMaintenance: iso(NOW - 29 * DAY) }, NOW)).toBe(false);
    expect(maintenanceDue({ lastMaintenance: iso(NOW - 31 * DAY) }, NOW)).toBe(true);
    expect(verifyDue({ lastVerified: iso(NOW - DAY) }, NOW)).toBe(false);
    expect(verifyDue({}, NOW)).toBe(true);
  });
});

describe("doctor findings", () => {
  const status = (s: object) => ({ version: 1 as const, targets: { usb: { repository: "/backup/usb", ...s } } });

  test("no targets is a warning; an invalid config or status file is an error", () => {
    expect(codes(backupFindings({ ok: true, targets: [] }, EMPTY_STATUS, NOW))).toEqual([
      "warning:backup.unconfigured",
    ]);
    expect(codes(backupFindings({ ok: false, message: "x" }, EMPTY_STATUS, NOW))).toEqual([
      "error:backup.config-invalid",
    ]);
    expect(codes(backupFindings(TARGETS, null, NOW))).toEqual(["error:backup.status-invalid"]);
  });

  test("missing, stale after 3 days (warning) and 14 days (error)", () => {
    expect(codes(backupFindings(TARGETS, EMPTY_STATUS, NOW))).toEqual(["error:backup.missing"]);
    const fresh = { lastSuccess: iso(NOW - 2 * DAY), lastVerified: iso(NOW - 2 * DAY) };
    expect(backupFindings(TARGETS, status(fresh), NOW)).toEqual([]);
    const old = { lastSuccess: iso(NOW - 4 * DAY), lastVerified: iso(NOW - 4 * DAY) };
    expect(codes(backupFindings(TARGETS, status(old), NOW))).toEqual(["warning:backup.stale"]);
    const older = { lastSuccess: iso(NOW - 15 * DAY), lastVerified: iso(NOW - 15 * DAY) };
    expect(codes(backupFindings(TARGETS, status(older), NOW))).toEqual(["error:backup.stale"]);
  });

  test("a backup without a verified restore doesn't count; an old verification warns", () => {
    expect(codes(backupFindings(TARGETS, status({ lastSuccess: iso(NOW) }), NOW))).toEqual(["error:backup.unverified"]);
    const late = { lastSuccess: iso(NOW), lastVerified: iso(NOW - 46 * DAY) };
    expect(codes(backupFindings(TARGETS, status(late), NOW))).toEqual(["warning:backup.unverified"]);
  });

  test("a failure after the last success is reported; an older one is not", () => {
    const failing = {
      lastSuccess: iso(NOW - DAY),
      lastVerified: iso(NOW - DAY),
      lastError: { at: iso(NOW), step: "backup", message: "disk not mounted" },
    };
    const found = backupFindings(TARGETS, status(failing), NOW);
    expect(codes(found)).toEqual(["warning:backup.failing"]);
    expect(found[0]?.message).toContain("disk not mounted");
    const recovered = { ...failing, lastSuccess: iso(NOW + 1) };
    expect(backupFindings(TARGETS, status(recovered), NOW + 1)).toEqual([]);
  });
});

describe("status bound to a repository (B3)", () => {
  const verified = { lastSuccess: iso(NOW), lastVerified: iso(NOW), lastMaintenance: iso(NOW) };
  const target = { name: "usb", repository: "/backup/usb" };

  test("times recorded for another repository address, or with none recorded, don't count", () => {
    const other = {
      version: 1 as const,
      targets: { usb: { repository: "/backup/old", repositoryId: "a", ...verified } },
    };
    expect(codes(backupFindings(TARGETS, other, NOW))).toEqual(["error:backup.missing"]);
    const legacy = { version: 1 as const, targets: { usb: verified } };
    expect(codes(backupFindings(TARGETS, legacy, NOW))).toEqual(["error:backup.missing"]);
    expect(targetStatus(legacy, target)).toBeUndefined();
  });

  test("a new repository ID at the same address drops the old times; the same ID keeps them", () => {
    const status = {
      version: 1 as const,
      targets: { usb: { repository: "/backup/usb", repositoryId: "a", ...verified } },
    };
    expect(bindTargetStatus(status, target, "a")).toBe(status);
    expect(bindTargetStatus(status, target, "b").targets["usb"]).toEqual({
      repository: "/backup/usb",
      repositoryId: "b",
    });
    const moved = bindTargetStatus(status, { name: "usb", repository: "/backup/new" }, "a");
    expect(moved.targets["usb"]).toEqual({ repository: "/backup/new", repositoryId: "a" });
    expect(parseBackupStatus(JSON.stringify({ version: 1, targets: { usb: { repositoryId: 7 } } }))).toBeNull();
  });
});

describe("inline credentials in repository addresses (S4)", () => {
  test("refuses passwords, tokens and inline rclone secrets; keeps plain SSH user names", () => {
    for (const bad of [
      "rest:https://user:secret@example.invalid/repo",
      "rest:https://token@example.invalid/repo",
      "s3:https://key:secret@s3.example.invalid/bucket",
      "sftp://user:secret@host.example.invalid/backups",
      "rclone::s3,access_key_id=AKIA,secret_access_key=x:bucket/path",
    ])
      expect(inlineCredential(bad)).not.toBeNull();
    for (const good of [
      "/Volumes/Disk/brain",
      "sftp:robin@host.example.invalid:/backups/brain",
      "sftp://robin@host.example.invalid/backups/brain",
      "rest:https://example.invalid/repo",
      "s3:https://s3.example.invalid/bucket/brain",
      "rclone:remote:brain",
      "b2:bucket:brain",
    ])
      expect(inlineCredential(good)).toBeNull();
  });

  test("a manifest with an inline credential is an invalid backup configuration", () => {
    const result = parseBackupConfig({
      backup: { targets: [{ name: "cloud", repository: "rest:https://user:secret@example.invalid/repo" }] },
    });
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.message).toContain("password or token");
    expect(result.ok ? "" : result.message).not.toContain("secret@");
  });
});

describe("exclusions", () => {
  test("derived/ and .lares/state/ at the root, node_modules anywhere; .git is included", () => {
    expect(isBackupExcluded("derived")).toBe(true);
    expect(isBackupExcluded("derived/x.json")).toBe(true);
    expect(isBackupExcluded("areas/derived/x.md")).toBe(false);
    expect(isBackupExcluded(".lares/state/turn.json")).toBe(true);
    expect(isBackupExcluded(".lares/statement.md")).toBe(false);
    expect(isBackupExcluded(".lares/app/node_modules/yaml/index.js")).toBe(true);
    expect(isBackupExcluded(".git/HEAD")).toBe(false);
    expect(isBackupExcluded(".lares/app/desktop/target/debug/app")).toBe(true);
    expect(isBackupExcluded(".lares/app/desktop/src-tauri/src/main.rs")).toBe(false);
    expect(isBackupExcluded("areas/media-log/data/games.csv")).toBe(false);
  });

  test("Restic exclude arguments are anchored at the vault", () => {
    expect(resticExcludeArgs("/home/robin/brain", "/")).toEqual([
      "--exclude",
      "/home/robin/brain/derived",
      "--exclude",
      "/home/robin/brain/workspaces",
      "--exclude",
      "/home/robin/brain/.lares/state",
      "--exclude",
      "/home/robin/brain/.lares/app/desktop/target",
      "--exclude",
      "/home/robin/brain/.lares/app/desktop/ui/dist",
      "--exclude",
      "/home/robin/brain/.lares/app/desktop/src-tauri/gen",
      "--exclude",
      "/home/robin/brain/.lares/app/desktop/src-tauri/permissions/autogenerated",
      "--exclude",
      "node_modules",
    ]);
    expect(resticExcludeArgs("C:\\Users\\robin\\brain\\", "\\")[1]).toBe("C:\\Users\\robin\\brain\\derived");
  });
});

describe("restore comparison", () => {
  const file = (digest: string, mtimeMs = 0, executable = false): TreeEntry => ({
    kind: "file",
    digest,
    executable,
    mtimeMs,
  });
  const START = 1000;

  test("identical trees match; excluded paths are ignored", () => {
    const vault = new Map([
      ["a.md", file("1")],
      [".git/HEAD", file("2")],
      ["derived/x", file("3")],
    ]);
    const restored = new Map([
      ["a.md", file("1")],
      [".git/HEAD", file("2")],
    ]);
    expect(compareRestore(vault, restored, START)).toEqual({
      mismatches: [],
      changedSince: [],
      extra: [],
      compared: 2,
    });
  });

  test("a differing or missing file that predates the snapshot is a mismatch, as is a lost executable bit", () => {
    const vault = new Map([
      ["a.md", file("1")],
      ["b.md", file("2")],
      ["hook", file("3", 0, true)],
      ["link", { kind: "symlink", target: "a.md", mtimeMs: 0 } as TreeEntry],
    ]);
    const restored = new Map([
      ["a.md", file("X")],
      ["hook", file("3", 0, false)],
      ["link", { kind: "symlink", target: "b.md", mtimeMs: 0 } as TreeEntry],
    ]);
    expect(compareRestore(vault, restored, START).mismatches).toEqual(["a.md", "b.md", "hook", "link"]);
  });

  test("files changed after the snapshot started, and files deleted since, are not failures", () => {
    const vault = new Map([["a.md", file("new", START + 5)]]);
    const restored = new Map([
      ["a.md", file("old")],
      ["gone.md", file("1")],
    ]);
    expect(compareRestore(vault, restored, START)).toEqual({
      mismatches: [],
      changedSince: ["a.md"],
      extra: ["gone.md"],
      compared: 1,
    });
  });
});

describe("scheduler definitions (text)", () => {
  const input: ScheduleInput = {
    vaultName: "brain",
    vault: "/home/robin/my brain",
    shim: "/home/robin/my brain/.lares/bin/lares",
    pathDirs: ["/home/robin/.bun/bin", "/opt/restic"],
    hour: 7,
    minute: 5,
  };

  test("times of day", () => {
    expect(parseTimeOfDay("13:00")).toEqual({ hour: 13, minute: 0 });
    expect(parseTimeOfDay("7:05")).toEqual({ hour: 7, minute: 5 });
    expect(parseTimeOfDay("24:00")).toBeNull();
    expect(parseTimeOfDay("1pm")).toBeNull();
  });

  test("launchd: a per-user agent that runs the vault's shim daily and logs to .lares/state", () => {
    const d = launchdDefinition({ ...input, vault: "/Users/robin/a&b", shim: "/Users/robin/a&b/.lares/bin/lares" });
    expect(d.files.map((f) => f.path)).toEqual(["Library/LaunchAgents/lares.backup.brain.plist"]);
    const text = d.files[0]?.text ?? "";
    expect(text).toContain("<string>lares.backup.brain</string>");
    expect(text).toContain("<string>/Users/robin/a&amp;b/.lares/bin/lares</string>\n\t\t<string>backup</string>");
    expect(text).toContain("<string>--notify</string>");
    expect(text).toContain("<key>Hour</key>\n\t\t<integer>7</integer>");
    expect(text).toContain("/home/robin/.bun/bin:/opt/restic:/usr/bin");
    expect(text).toContain("/Users/robin/a&amp;b/.lares/state/backup.log");
    expect(text).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
    expect(d.activate).toBe("launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/lares.backup.brain.plist");
  });

  test("systemd: a oneshot service and a persistent daily timer, values quoted", () => {
    const d = systemdDefinition({ ...input, vault: "/home/robin/100% $real" });
    const [service, timer] = d.files;
    expect(service?.path).toBe(".config/systemd/user/lares-backup-brain.service");
    expect(timer?.path).toBe(".config/systemd/user/lares-backup-brain.timer");
    expect(service?.text).toContain("Type=oneshot");
    expect(service?.text).toContain('WorkingDirectory="/home/robin/100%% $$real"');
    expect(service?.text).toContain('ExecStart="/home/robin/my brain/.lares/bin/lares" "backup" "run" "--notify"');
    expect(service?.text).toContain('Environment="PATH=/home/robin/.bun/bin:/opt/restic:/usr/local/bin:/usr/bin:/bin"');
    expect(timer?.text).toContain("OnCalendar=*-*-* 07:05:00");
    expect(timer?.text).toContain("Persistent=true");
    expect(timer?.text).toContain("WantedBy=timers.target");
    expect(d.activate).toBe("systemctl --user daemon-reload && systemctl --user enable --now lares-backup-brain.timer");
  });

  test("Task Scheduler: a daily task that starts when available and runs lares.cmd", () => {
    const d = taskSchedulerDefinition(
      { ...input, vault: "C:\\Users\\robin\\brain", shim: "C:\\Users\\robin\\brain\\.lares\\bin\\lares.cmd" },
      "2026-12-07",
    );
    const text = d.files[0]?.text ?? "";
    expect(d.files[0]?.path).toBe("lares\\backup-brain.xml");
    expect(text).toContain("<StartBoundary>2026-12-07T07:05:00</StartBoundary>");
    expect(text).toContain("<StartWhenAvailable>true</StartWhenAvailable>");
    expect(text).toContain("<Command>C:\\Users\\robin\\brain\\.lares\\bin\\lares.cmd</Command>");
    expect(text).toContain("<Arguments>backup run --notify</Arguments>");
    expect(text).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    expect(d.activate).toBe(
      'schtasks /Create /TN "Lares\\backup-brain" /XML "%LOCALAPPDATA%\\lares\\backup-brain.xml" /F',
    );
  });
});

describe("the backup choice (ADR 0020)", () => {
  const manifest = "# kept\nlares: 0.0.0\nvault:\n  name: v\n";
  const parse = (text: string) => {
    const parsed = parseYamlMapping(text);
    return parseBackupConfig(parsed.ok ? parsed.value : null);
  };

  test("modes parse; none needs its confirmation date and no targets", () => {
    expect(parseBackupConfig({ backup: { mode: "local" } })).toEqual({ ok: true, targets: [], mode: "local" });
    expect(parseBackupConfig({ backup: { mode: "none", confirmed: "2026-12-10" } })).toEqual({
      ok: true,
      targets: [],
      mode: "none",
      confirmed: "2026-12-10",
    });
    expect(parseBackupConfig({ backup: { mode: "cloud" } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { mode: "none" } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { mode: "local", confirmed: "2026-12-10" } }).ok).toBe(false);
    expect(
      parseBackupConfig({
        backup: { mode: "none", confirmed: "2026-12-10", targets: [{ name: "usb", repository: "/b" }] },
      }).ok,
    ).toBe(false);
  });

  test("none turns every backup finding into one warning that stays", () => {
    const none = { ok: true as const, targets: [], mode: "none" as const, confirmed: "2026-12-10" };
    const found = backupFindings(none, null, NOW);
    expect(codes(found)).toEqual(["warning:backup.none"]);
    expect(found[0]?.message).toContain("this machine is the only copy");
    expect(found[0]?.message).toContain("lares backup init");
    expect(codes(backupFindings(none, EMPTY_STATUS, NOW + 400 * DAY))).toEqual(["warning:backup.none"]);
    expect(codes(backupFindings({ ok: true, targets: [], mode: "local" }, EMPTY_STATUS, NOW))).toEqual([
      "warning:backup.unconfigured",
    ]);
  });

  test("recording none keeps the manifest's comments, and refuses while targets exist", () => {
    const set = setBackupMode(manifest, "none", "2026-12-10");
    expect(set.ok && set.text.startsWith("# kept\n")).toBe(true);
    expect(set.ok && parse(set.text)).toMatchObject({ mode: "none", confirmed: "2026-12-10" });
    expect(setBackupMode(manifest, "none").ok).toBe(false);
    const withTarget = addBackupTarget(manifest, { name: "usb", repository: "/b" });
    expect(withTarget.ok && setBackupMode(withTarget.text, "none", "2026-12-10").ok).toBe(false);
    const offsite = set.ok ? setBackupMode(set.text, "offsite") : set;
    expect(offsite.ok && parse(offsite.text)).toEqual({ ok: true, targets: [], mode: "offsite" });
  });

  test("a first target ends none; an off-machine target upgrades local", () => {
    const none = setBackupMode(manifest, "none", "2026-12-10");
    const local = none.ok ? addBackupTarget(none.text, { name: "usb", repository: "/Volumes/B/v" }) : none;
    expect(local.ok && parse(local.text)).toMatchObject({ mode: "local" });
    expect(local.ok && local.text).not.toContain("confirmed");
    const offsite = local.ok ? addBackupTarget(local.text, { name: "cloud", repository: "rclone:r:v" }) : local;
    expect(offsite.ok && parse(offsite.text)).toMatchObject({ mode: "offsite" });
    const remoteFirst = none.ok ? addBackupTarget(none.text, { name: "cloud", repository: "sftp:h:/v" }) : none;
    expect(remoteFirst.ok && parse(remoteFirst.text)).toMatchObject({ mode: "offsite" });
    const legacy = addBackupTarget(manifest, { name: "usb", repository: "/b" });
    expect(legacy.ok && parse(legacy.text)).not.toHaveProperty("mode");
  });
});

describe("externally managed backups (v0.3.0)", () => {
  const manifest = "# kept\nlares: 0.0.0\nvault:\n  name: v\n";
  const parse = (text: string) => {
    const parsed = parseYamlMapping(text);
    return parseBackupConfig(parsed.ok ? parsed.value : null);
  };
  const external = {
    ok: true as const,
    targets: [],
    mode: "external" as const,
    confirmed: "2026-12-16",
    description: "Time Machine to a NAS",
  };

  test("parses with its date and an optional description; rejects the combinations that make no sense", () => {
    expect(parseBackupConfig({ backup: { mode: "external", confirmed: "2026-12-16" } })).toEqual({
      ok: true,
      targets: [],
      mode: "external",
      confirmed: "2026-12-16",
    });
    expect(
      parseBackupConfig({
        backup: { mode: "external", confirmed: "2026-12-16", description: "Time Machine to a NAS" },
      }),
    ).toEqual(external);
    // The date is required; a description and a date belong to their modes only; no targets next to it.
    expect(parseBackupConfig({ backup: { mode: "external" } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { mode: "external", confirmed: "yesterday" } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { mode: "none", confirmed: "2026-12-16", description: "x" } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { mode: "local", description: "x" } }).ok).toBe(false);
    expect(parseBackupConfig({ backup: { mode: "external", confirmed: "2026-12-16", description: 3 } }).ok).toBe(false);
    const withTarget = parseBackupConfig({
      backup: { mode: "external", confirmed: "2026-12-16", targets: [{ name: "usb", repository: "/b" }] },
    });
    expect(withTarget.ok).toBe(false);
    expect(!withTarget.ok && withTarget.message).toContain("backup.mode is external, but targets are listed");
  });

  test("a description is one short plain line, never a secret", () => {
    expect(backupDescriptionProblem("Time Machine to a NAS")).toBeNull();
    expect(backupDescriptionProblem("Backblaze B2 through Arq, nightly")).toBeNull();
    expect(backupDescriptionProblem("")).toContain("empty");
    expect(backupDescriptionProblem("  padded ")).toContain("spaces");
    expect(backupDescriptionProblem("two\nlines")).toContain("single line");
    expect(backupDescriptionProblem("x".repeat(BACKUP_DESCRIPTION_MAX + 1))).toContain("longer than");
    expect(backupDescriptionProblem("x".repeat(BACKUP_DESCRIPTION_MAX))).toBeNull();
    expect(backupDescriptionProblem("rclone to https://robin:hunter2@host/path")).toContain("password");
    expect(backupDescriptionProblem("password: hunter2")).toContain("password");
  });

  test("doctor's only finding is one informational message that says Lares can't verify the backups, and stays", () => {
    const found = backupFindings(external, null, NOW);
    expect(codes(found)).toEqual(["info:backup.external"]);
    const message = found[0]?.message ?? "";
    expect(message).toContain("managed outside Lares (Time Machine to a NAS)");
    expect(message).toContain("confirmed on 2026-12-16");
    expect(message).toContain("can't see them");
    expect(message).toContain("whether a restore works");
    expect(message).toContain("lares backup init");
    // It claims nothing: no "verified", "recent" or "healthy".
    expect(message).not.toMatch(/\b(is|are) (verified|recent|healthy|fine)\b/);
    expect(codes(backupFindings(external, EMPTY_STATUS, NOW + 400 * DAY))).toEqual(["info:backup.external"]);
    // Without a description it reads the same, minus the parentheses.
    const { description: _description, ...bare } = external;
    expect(backupFindings(bare, null, NOW)[0]?.message).toContain("managed outside Lares, as confirmed");
    expect(Object.keys(BACKUP_CODES)).toContain("backup.external");
    // A stale or missing status file is irrelevant to an external record.
    expect(codes(backupFindings(external, { version: 1, targets: { gone: {} } }, NOW))).toEqual([
      "info:backup.external",
    ]);
  });

  test("recording it keeps comments and replaces a previous choice's date; a changed description keeps the date", () => {
    const set = setBackupMode(manifest, "external", "2026-12-16", "Time Machine to a NAS");
    expect(set.ok && set.text.startsWith("# kept\n")).toBe(true);
    expect(set.ok && parse(set.text)).toEqual(external);
    // From "none": same `confirmed` key, new date.
    const none = setBackupMode(manifest, "none", "2026-12-10");
    const fromNone = none.ok ? setBackupMode(none.text, "external", "2026-12-16") : none;
    expect(fromNone.ok && parse(fromNone.text)).toEqual({
      ok: true,
      targets: [],
      mode: "external",
      confirmed: "2026-12-16",
    });
    // Without a description the existing one stays; with one it changes.
    const kept = set.ok ? setBackupMode(set.text, "external", "2026-12-16") : set;
    expect(kept.ok && parse(kept.text)).toMatchObject({ description: "Time Machine to a NAS" });
    const changed = set.ok ? setBackupMode(set.text, "external", "2026-12-16", "Arq to B2") : set;
    expect(changed.ok && parse(changed.text)).toMatchObject({ description: "Arq to B2", confirmed: "2026-12-16" });
  });

  test("refuses without a date, with a bad description, while targets exist, or a description for another mode", () => {
    expect(setBackupMode(manifest, "external").ok).toBe(false);
    expect(setBackupMode(manifest, "external", "soon").ok).toBe(false);
    const bad = setBackupMode(manifest, "external", "2026-12-16", "token: abc\nsecond line");
    expect(bad.ok).toBe(false);
    expect(setBackupMode(manifest, "local", undefined, "x").ok).toBe(false);
    const withTarget = addBackupTarget(manifest, { name: "usb", repository: "/b" });
    const refused = withTarget.ok ? setBackupMode(withTarget.text, "external", "2026-12-16") : withTarget;
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.message).toContain("Remove them from manifest.yaml first");
  });

  test("switching away removes the external record: to none, to another mode, and with a first Lares target", () => {
    const set = setBackupMode(manifest, "external", "2026-12-16", "Time Machine to a NAS");
    if (!set.ok) throw new Error(set.message);
    const none = setBackupMode(set.text, "none", "2026-12-17");
    expect(none.ok && parse(none.text)).toEqual({ ok: true, targets: [], mode: "none", confirmed: "2026-12-17" });
    expect(none.ok && none.text).not.toContain("description");
    const offsite = setBackupMode(set.text, "offsite");
    expect(offsite.ok && parse(offsite.text)).toEqual({ ok: true, targets: [], mode: "offsite" });
    const local = addBackupTarget(set.text, { name: "usb", repository: "/Volumes/B/v" });
    expect(local.ok && parse(local.text)).toMatchObject({ mode: "local", targets: [{ name: "usb" }] });
    expect(local.ok && local.text).not.toMatch(/confirmed|description/);
    const remote = addBackupTarget(set.text, { name: "cloud", repository: "sftp:h:/v" });
    expect(remote.ok && parse(remote.text)).toMatchObject({ mode: "offsite" });
    expect(remote.ok && remote.text).not.toMatch(/confirmed|description/);
  });
});
