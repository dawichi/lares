import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { archiveCommand } from "../src/archive.ts";
import { securityArea } from "../src/change-plan.ts";
import { contextCommand } from "../src/context.ts";
import { doctor } from "../src/doctor.ts";
import { putImage } from "../src/evolution-files.ts";
import { fullVault, write } from "./git-vault.ts";

const now = () => new Date("2026-04-01T10:00:00Z");
const dest = "loops.year-2026.md";
const first =
  "| L-001 | Repair | done | 2025-01-01 | 2026-04-30 | home | [Notes](home.md) | 2026-01-01 | fixed \\| checked |";
function fixture() {
  const v = fullVault();
  write(
    v.dir,
    "loops.md",
    "---\ntype: registry\nschema: loops\n---\n| id | title | status | opened | review | area | source | closed |\n|---|---|---|---|---|---|---|---|\n",
  );
  write(
    v.dir,
    "reminders.md",
    "---\ntype: registry\nschema: reminders\n---\n| id | date | time | title | status | area | source | closed |\n|---|---|---|---|---|---|---|---|\n",
  );
  const read = (p: string) => readFileSync(join(v.dir, p), "utf8");
  const header = read("loops.md").replace("closed |", "closed | outcome |").replace("|---|", "|---|---|");
  const rows = [
    first,
    first.replace("001", "002").replace("2026-01-01", "2026-01-02"),
    first.replace("001", "003").replace("2026-01-01", ""),
    first.replace("001", "004").replace("done", "waiting"),
    first.replace("001", "005").replace("done", "dropped").replace("2026-01-01", "2025-12-30"),
  ];
  const loops = `${header}${rows.join("\n")}\n`;
  write(v.dir, "loops.md", loops);
  write(
    v.dir,
    "reminders.md",
    `${read("reminders.md")}| R-001 | 2026-11-20 | | Call | dismissed | home | note | 2025-12-01 |\n`,
  );
  const plan = () => archiveCommand(["plan"], v.dir, now);
  const approval = async () => {
    const result = await plan();
    expect(result.out).toContain("Plan digest:");
    return ["apply", "--approve", `ordinary:${/Plan digest: (\w+)/.exec(result.out)?.[1]}`];
  };
  const check = () => doctor({ vault: v.dir, json: false, only: "contract", wallClock: () => now().getTime() });
  return { ...v, read, loops, plan, approval, check };
}

test("archive uses confirmed closure dates, keeps exact rows, history search and cross-file uniqueness", async () => {
  const v = fixture();
  try {
    expect((await v.check()).out).toContain("registry.archive-ready");
    const args = await v.approval();
    expect(existsSync(join(v.dir, dest))).toBe(false);
    expect((await archiveCommand(args, v.dir, now)).code).toBe(0);
    expect(v.read(dest)).toContain(first);
    if (process.platform !== "win32") expect(statSync(join(v.dir, dest)).mode & 0o777).toBe(0o600);
    expect(v.read("loops.year-2025.md")).toContain("L-005");
    expect(v.read("reminders.year-2025.md")).toContain("R-001");
    for (const id of ["002", "003", "004"]) expect(v.read("loops.md")).toContain(`L-${id}`);
    expect((await v.check()).out).not.toContain("registry.archive-ready");
    expect((await contextCommand(v.dir, "L-001", false)).out).toContain(dest);
    expect((await archiveCommand(args, v.dir, now)).out).toContain("No file changes");
    write(v.dir, "loops.md", v.read("loops.md").replace("waiting", "done"));
    expect((await archiveCommand(await v.approval(), v.dir, now)).code).toBe(0);
    expect(v.read(dest)).toContain("L-004");
    write(v.dir, "loops.md", `${v.read("loops.md") + first}\n`);
    expect((await v.check()).out).toContain("registry.duplicate-id");
    expect((await v.plan()).code).toBe(1);
  } finally {
    v.cleanup();
  }
});
test("stale approvals and interrupted writes leave originals intact", async () => {
  const v = fixture();
  try {
    const args = await v.approval();
    write(v.dir, "loops.md", v.loops.replace("Repair", "Review"));
    expect((await archiveCommand(args, v.dir, now)).code).toBe(1);
    write(v.dir, "loops.md", v.loops);
    const result = await archiveCommand(args, v.dir, now, (root, path, file) => {
      if (path === "reminders.md") throw Error("interrupted");
      putImage(root, path, file);
    });
    expect(result.out).toContain("interrupted");
    expect(v.read("loops.md")).toBe(v.loops);
    expect(existsSync(join(v.dir, dest))).toBe(false);
    if (process.platform !== "win32") {
      symlinkSync("loops.md", join(v.dir, dest));
      expect((await v.plan()).code).toBe(1);
    }
  } finally {
    v.cleanup();
  }
});
test("hardening-only changes require terminal review", () => {
  expect(securityArea({ path: ".lares/app/desktop/ui/public/harden.js", before: null, after: null })).not.toBeNull();
});

test("a change to the filing command alone requires terminal review", () => {
  expect(securityArea({ path: ".lares/app/cli/src/file.ts", before: null, after: null })).toBe(
    "Hooks and agent integrations",
  );
  expect(securityArea({ path: ".lares/app/desktop/ui/src/file.ts", before: null, after: null })).toBeNull();
});
