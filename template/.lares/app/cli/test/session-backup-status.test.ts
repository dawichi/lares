import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type HookDecision, hook } from "../src/hook.ts";
import { git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const NOW = Date.parse("2026-06-30T12:00:00Z");
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const REPO = "sftp:backup-host:/srv/restic/vault";

/** A vault whose manifest has the given `backup:` section and, optionally, the status file. */
function vaultWith(backup: string, status?: unknown | string): string {
  const v = tempVault();
  cleanups.push(v.cleanup);
  const manifest = join(v.dir, ".lares/manifest.yaml");
  write(v.dir, ".lares/manifest.yaml", `${readFileSync(manifest, "utf8")}${backup}`);
  if (status !== undefined)
    write(v.dir, ".lares/state/backup-status.json", typeof status === "string" ? status : JSON.stringify(status));
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v.dir;
}

async function context(dir: string): Promise<string> {
  const result = await hook("session-start", JSON.stringify({ session: "s1" }), { vault: dir, now: () => NOW });
  expect(result.code).toBe(0);
  const decision = JSON.parse(result.out) as HookDecision;
  const text = decision.decision === "allow" && decision.context !== undefined ? decision.context : "";
  // Only the backup part: the rest of the context has its own words ("overdue", "safety: ok").
  const from = text.indexOf("backup: ");
  return from < 0 ? "" : text.slice(from, text.indexOf("; Use lares context", from));
}

const withTarget = `backup:\n  targets:\n    - name: main\n      repository: ${REPO}\n`;
const target = (change: object) => ({ version: 1, targets: { main: { repository: REPO, ...change } } });

describe("session-start backup line", () => {
  test("no configuration: says Lares knows of no backup, not that data is safe", async () => {
    const text = await context(vaultWith(""));
    expect(text).toContain("backup: not configured; Lares knows of no copy of the vault besides this machine");
    expect(text).not.toMatch(/protected|safe/);
  });

  test("a target with a successful backup and a verified restore reports both ages", async () => {
    const text = await context(vaultWith(withTarget, target({ lastSuccess: iso(2), lastVerified: iso(10) })));
    expect(text).toContain('backup: "main": last successful backup 2 days ago, last verified restore 10 days ago');
    expect(text).not.toContain("overdue");
  });

  test("a backup without a verified restore is called unproven", async () => {
    const text = await context(vaultWith(withTarget, target({ lastSuccess: iso(0) })));
    expect(text).toContain('"main": last successful backup today, no verified restore yet, so a restore is unproven');
  });

  test("old backups and verifications are marked overdue", async () => {
    const text = await context(vaultWith(withTarget, target({ lastSuccess: iso(5), lastVerified: iso(60) })));
    expect(text).toContain(
      '"main": last successful backup 5 days ago (overdue), last verified restore 60 days ago (overdue)',
    );
  });

  test("a target never backed up, or recorded for another repository, has no successful backup", async () => {
    expect(await context(vaultWith(withTarget))).toContain(
      'backup: "main": no successful backup recorded on this machine',
    );
    const other = {
      version: 1,
      targets: { main: { repository: "/elsewhere", lastSuccess: iso(1), lastVerified: iso(1) } },
    };
    expect(await context(vaultWith(withTarget, other))).toContain('"main": no successful backup recorded');
  });

  test("a failed first run is distinct from never running", async () => {
    const failed = target({ lastError: { at: iso(1), step: "backup", message: "private details" } });
    const text = await context(vaultWith(withTarget, failed));
    expect(text).toContain("no successful backup recorded on this machine, the latest run failed (run lares doctor)");
    expect(text).not.toContain("private details");
  });

  test("a failure after the last success is flagged", async () => {
    const failed = target({
      lastSuccess: iso(3),
      lastVerified: iso(3),
      lastError: { at: iso(1), step: "backup", message: "boom" },
    });
    const text = await context(vaultWith(withTarget, failed));
    expect(text).toContain("the latest run failed (run lares doctor)");
    expect(text).not.toContain("boom");
  });

  test("an unreadable status file means the state is unknown", async () => {
    const text = await context(vaultWith(withTarget, "{ not json"));
    expect(text).toContain("backup: the status file can't be read, so the backup state is unknown (run lares doctor)");
  });

  test("an invalid backup section means the state is unknown", async () => {
    const text = await context(vaultWith("backup: nope\n"));
    expect(text).toContain("backup: the backup section of the manifest is invalid, so the backup state is unknown");
  });

  test("external backups are unverified by Lares and their description is not echoed", async () => {
    const text = await context(
      vaultWith("backup:\n  mode: external\n  confirmed: 2026-06-01\n  description: Nightly disk image\n"),
    );
    expect(text).toContain(
      "backup: managed outside Lares; Lares can't tell whether it runs or whether a restore works",
    );
    expect(text).not.toContain("Nightly disk image");
  });

  test("no backup by choice says the machine holds the only copy", async () => {
    const text = await context(vaultWith("backup:\n  mode: none\n  confirmed: 2026-06-01\n"));
    expect(text).toContain("backup: none, by the owner's choice; this machine holds the only copy of the vault");
  });

  test("never shows the repository address or a path", async () => {
    const text = await context(vaultWith(withTarget, target({ lastSuccess: iso(1), lastVerified: iso(1) })));
    expect(text).not.toContain("backup-host");
    expect(text).not.toContain("/srv/restic");
    expect(text).not.toContain("sftp");
  });
});
