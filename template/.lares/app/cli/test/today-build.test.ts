import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { buildSnapshot, type VaultPath } from "@lares/core";
import { buildCommand, resolveDate, todayCommand } from "../src/today.ts";
import { fullVault, GIT_ENV, git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const REMINDERS = [
  "---",
  "type: registry",
  "schema: reminders",
  "---",
  "",
  "| id | date | title | status | area | source |",
  "|---|---|---|---|---|---|",
  "| R-001 | 2026-12-01 | Pay the quarterly home insurance | pending | home | Insurance letter |",
  "| R-002 | 2026-12-20 | Renew the tablet warranty | pending | home | Robin |",
  "",
].join("\n");

function vault(): string {
  const v = fullVault();
  cleanups.push(v.cleanup);
  write(v.dir, "reminders.md", REMINDERS);
  write(v.dir, ".gitignore", ".lares/app\nderived/\n");
  git(v.dir, "add", "-A");
  // A fixed commit date: the report date below is fixed too, and must not depend on the real clock.
  const dated = Bun.spawnSync(["git", "commit", "-q", "-m", "lares: update reminders.md"], {
    cwd: v.dir,
    env: {
      ...process.env,
      ...GIT_ENV,
      GIT_AUTHOR_DATE: "2026-12-07T10:00:00Z",
      GIT_COMMITTER_DATE: "2026-12-07T10:00:00Z",
    },
  });
  if (dated.exitCode !== 0) throw new Error(dated.stderr.toString());
  return v.dir;
}

const MANIFEST_SCHEMA = await Bun.file(
  new URL("../../../schemas/framework/manifest.schema.json", import.meta.url),
).text();

describe("dates", () => {
  const now = () => new Date("2026-12-31T23:30:00Z");
  const system = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const systemDate = new Intl.DateTimeFormat("en-CA", { timeZone: system }).format(now());
  const resolved = (manifest: string | undefined, date?: string) => {
    const files = new Map<VaultPath, string>([
      [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
    ]);
    if (manifest !== undefined) files.set(".lares/manifest.yaml" as VaultPath, manifest);
    return resolveDate(buildSnapshot(files), { now, date });
  };
  const manifest = (timezone: string, extra = "") =>
    `lares: 0.7.0\nbun: 1.3.0\nvault:\n  name: Test\n${timezone}modules: []\n${extra}`;

  test("the vault timezone wins over the machine's, also when another manifest key is invalid", () => {
    for (const extra of ["", "unknown_key: true\n"]) {
      expect(resolved(manifest("  timezone: Europe/Madrid\n", extra))).toEqual({ date: "2027-01-01" });
      expect(resolved(manifest("  timezone: America/New_York\n", extra))).toEqual({ date: "2026-12-31" });
    }
  });

  test("without a usable vault timezone it follows the system zone and says why", () => {
    for (const [text, why] of [
      [undefined, "is not set"],
      [manifest("  timezone: Not/AZone\n"), '"Not/AZone" is unknown'],
      [manifest(""), "couldn't be read from the manifest"],
      ["vault: [\n", "couldn't be read from the manifest"],
    ] as const) {
      expect(resolved(text)).toEqual({
        date: systemDate,
        note: `The vault timezone ${why}; used the system timezone (${system}).`,
      });
    }
  });

  test("--date comes before any timezone", () => {
    expect(resolved(manifest("  timezone: Europe/Madrid\n"), "2026-02-01")).toEqual({ date: "2026-02-01" });
  });
});

describe("lares today", () => {
  test("reports overdue and upcoming items and recent agent commits", async () => {
    const dir = vault();
    const result = await todayCommand({ vault: dir, json: true, date: "2026-12-07" });
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out);
    expect(report.overdue.map((i: { id: string }) => i.id)).toEqual(["R-001"]);
    expect(report.upcoming.map((i: { id: string }) => i.id)).toEqual(["R-002"]);
    expect(report.recentChanges.map((c: { subject: string }) => c.subject)).toEqual(["lares: update reminders.md"]);
  }, 30_000);

  test("without --date it uses the injected clock in the vault timezone (UTC here)", async () => {
    const dir = vault();
    const result = await todayCommand({ vault: dir, json: false, now: () => new Date("2026-12-20T12:00:00Z") });
    expect(result.out).toStartWith("Today 2026-12-20");
    expect(result.out).toContain("R-002");
  }, 30_000);

  test("a bad --date is a usage error", async () => {
    expect((await todayCommand({ vault: vault(), json: false, date: "2026-02-30" })).code).toBe(2);
  }, 30_000);
});

describe("lares build", () => {
  test("writes derived/, replaces stale files, and is byte-identical on rebuild", async () => {
    const dir = vault();
    write(dir, "derived/stale.json", "{}");
    expect((await buildCommand({ vault: dir, date: "2026-12-07" })).code).toBe(0);
    expect(existsSync(join(dir, "derived/stale.json"))).toBe(false);
    const first = readFileSync(join(dir, "derived/today.json"), "utf8");
    expect(JSON.parse(first).overdue[0].id).toBe("R-001");
    await buildCommand({ vault: dir, date: "2026-12-07" });
    expect(readFileSync(join(dir, "derived/today.json"), "utf8")).toBe(first);
    expect(git(dir, "status", "--porcelain")).toBe("");
  }, 30_000);

  test("refuses when Git does not ignore derived/", async () => {
    const dir = vault();
    write(dir, ".gitignore", ".lares/app\n");
    const result = await buildCommand({ vault: dir, date: "2026-12-07" });
    expect(result.code).toBe(2);
    expect(result.out).toContain("does not ignore derived/");
    expect(existsSync(join(dir, "derived"))).toBe(false);
  }, 30_000);

  test("refuses outside a Git repository and when derived is a symlink", async () => {
    const plain = tempVault({ git: false });
    cleanups.push(plain.cleanup);
    expect((await buildCommand({ vault: plain.dir, date: "2026-12-07" })).code).toBe(2);
    const dir = vault();
    const elsewhere = tempVault({ git: false });
    cleanups.push(elsewhere.cleanup);
    symlinkSync(elsewhere.dir, join(dir, "derived"));
    expect((await buildCommand({ vault: dir, date: "2026-12-07" })).out).toContain("symlink");
  }, 30_000);
});
