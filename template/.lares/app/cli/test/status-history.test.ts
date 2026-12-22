import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contextCommand } from "../src/context.ts";
import { doctor } from "../src/doctor.ts";
import { run } from "../src/main.ts";
import { fullVault, write } from "./git-vault.ts";

// v0.5.3: a status note that reads like a log is a hint, never an error, and nothing is rewritten for the owner.
// Every name and fact below is fictional.
let vault: ReturnType<typeof fullVault>;

const FRONT = "---\ntype: status\narea: garden\nupdated: 2026-12-01\nsummary: The garden plan.\n---\n";
const LOG = Array.from(
  { length: 20 },
  (_, i) => `- 2026-11-${String(i + 1).padStart(2, "0")}: SECRET-ENTRY meeting about the greenhouse.`,
).join("\n");
const LOG_NOTE = `${FRONT}# Garden\n\nRaised cedar beds along the south fence.\n\n${LOG}\n`;

beforeAll(() => {
  vault = fullVault();
  write(vault.dir, "areas/garden/status.md", LOG_NOTE);
  write(vault.dir, "areas/pond/status.md", `${FRONT.replace("garden", "pond")}# Pond\n\nClean and stocked.\n`);
  write(
    vault.dir,
    "areas/pond/history.md",
    "# History\n\n2026-11-02: Stocked the pond with fish.\n2026-11-20: Cleaned the filter.\n",
  );
});

afterAll(() => vault.cleanup());

interface Report {
  ok: boolean;
  summary: { errors: number; warnings: number };
  issues: { code: string; severity: string; path: string; line?: number; message: string }[];
}

const snapshotOfFiles = () => [
  readFileSync(join(vault.dir, "areas/garden/status.md"), "utf8"),
  readFileSync(join(vault.dir, "areas/pond/status.md"), "utf8"),
  readFileSync(join(vault.dir, "areas/pond/history.md"), "utf8"),
];

describe("lares doctor and a status note that reads like a log", () => {
  test("--json reports one warning, exits 0 and leaves every file as it was", async () => {
    const before = snapshotOfFiles();
    const result = await doctor({ vault: vault.dir, json: true, only: "contract" });
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out) as Report;
    expect(report.ok).toBe(true);
    expect(report.summary.errors).toBe(0);
    const found = report.issues.filter((i) => i.code === "status.accumulated-history");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "warning", path: "areas/garden/status.md", line: 11 });
    expect(found[0]?.message).toContain("areas/garden/history.md");
    expect(found[0]?.message).toContain(".lares/skills/lares-memory/status-history.md");
    // A rewritten pond note with its dated history beside it, and the dated lines themselves, stay out of it.
    expect(report.issues.filter((i) => i.path.startsWith("areas/pond/"))).toEqual([]);
    expect(result.out).not.toContain("SECRET-ENTRY");
    expect(snapshotOfFiles()).toEqual(before);
    expect(existsSync(join(vault.dir, "areas/garden/history.md"))).toBe(false);
  });

  test("the text output and the command's own entry point exit 0 too", async () => {
    const text = await doctor({ vault: vault.dir, json: false, only: "contract" });
    expect(text.code).toBe(0);
    expect(text.out).toContain("status.accumulated-history");
    expect(text.out).not.toContain("SECRET-ENTRY");
    const viaMain = await run(["doctor", "--only", "contract", "--json", "--vault", vault.dir], vault.dir);
    expect(viaMain.code).toBe(0);
    expect((JSON.parse(viaMain.out) as Report).ok).toBe(true);
  });

  test("rewriting the note and moving the dated entries to history.md clears the hint", async () => {
    write(
      vault.dir,
      "areas/garden/status.md",
      `${FRONT}# Garden\n\nRaised cedar beds along the south fence.\n\nDated changes: [history.md](history.md).\n`,
    );
    write(vault.dir, "areas/garden/history.md", `# History\n\n${LOG}\n`);
    const result = await doctor({ vault: vault.dir, json: true, only: "contract" });
    expect(result.code).toBe(0);
    expect((JSON.parse(result.out) as Report).issues.map((i) => i.code)).not.toContain("status.accumulated-history");
  });
});

describe("lares context with an area's status and history", () => {
  test("the current status leads, and the dated past is still cited", async () => {
    write(
      vault.dir,
      "areas/garden/status.md",
      `${FRONT}# Garden\n\nRaised cedar beds along the south fence.\n\nDated changes: [history.md](history.md).\n`,
    );
    write(vault.dir, "areas/garden/history.md", `# History\n\n${LOG}\n`);
    const out = JSON.parse((await contextCommand(vault.dir, "greenhouse", true)).out) as {
      matches: { path: string }[];
    };
    expect(out.matches.map((m) => m.path)).toEqual(["areas/garden/history.md"]);
    const both = JSON.parse((await contextCommand(vault.dir, "garden", true)).out) as { matches: { path: string }[] };
    expect(both.matches.map((m) => m.path)).toContain("areas/garden/status.md");
    expect(both.matches.map((m) => m.path)).toContain("areas/garden/history.md");
    expect(both.matches[0]?.path).toBe("areas/garden/status.md");
  });
});
