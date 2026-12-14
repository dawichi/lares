import { describe, expect, test } from "bun:test";
import { buildSnapshot, daysBetween, derive, today, type VaultPath, vaultPath } from "../src/index.ts";

const LOOPS = JSON.stringify({
  type: "object",
  required: ["id", "title", "status", "review"],
  properties: {
    title: { type: "string" },
    status: { enum: ["open", "waiting", "done", "dropped"] },
    review: {
      type: "string",
      format: "date",
      "lares:agenda": { label: "title", status: "status", open: ["open", "waiting"] },
    },
  },
});
const REMINDERS = JSON.stringify({
  type: "object",
  required: ["id", "date", "title", "status"],
  properties: {
    title: { type: "string" },
    status: { enum: ["pending", "done", "dismissed"] },
    date: { type: "string", format: "date", "lares:agenda": { label: "title", status: "status", open: ["pending"] } },
  },
});

function vault(): Map<VaultPath, string> {
  const files: Record<string, string> = {
    ".lares/schemas/registries/loops.schema.json": LOOPS,
    ".lares/schemas/registries/reminders.schema.json": REMINDERS,
    "loops.md": [
      "---",
      "type: registry",
      "schema: loops",
      "---",
      "| id | title | status | review | area |",
      "|---|---|---|---|---|",
      "| L-001 | Late loop | open | 2026-11-30 | home |",
      "| L-002 | Waiting, due today | waiting | 2026-12-07 | home |",
      "| L-003 | Done long ago | done | 2026-01-01 | home |",
      "| L-004 | Far future | open | 2027-06-01 | home |",
      "| L-005 | Bad date | open | 2026-02-30 | home |",
    ].join("\n"),
    "reminders.md": [
      "---",
      "type: registry",
      "schema: reminders",
      "---",
      "| id | date | title | status | area |",
      "|---|---|---|---|---|",
      "| R-001 | 2026-12-21 | In 14 days | pending | home |",
      "| R-002 | 2026-12-22 | In 15 days | pending | home |",
      "| R-003 | 2026-12-01 | Dismissed | dismissed | home |",
      "| R-004 | 2026-12-06 | Yesterday | pending | media-log |",
    ].join("\n"),
  };
  return new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t]));
}

describe("today", () => {
  const report = today(buildSnapshot(vault()), "2026-12-07");

  test("overdue, due today and upcoming within the horizon; closed rows and invalid dates are skipped", () => {
    expect(report.overdue.map((i) => [i.id, i.days])).toEqual([
      ["L-001", -7],
      ["R-004", -1],
    ]);
    expect(report.dueToday.map((i) => i.id)).toEqual(["L-002"]);
    expect(report.upcoming.map((i) => [i.id, i.days])).toEqual([["R-001", 14]]);
    expect(report.dataIssues.errors).toBeGreaterThan(0); // L-005's impossible date
  });

  test("items point at their registry row", () => {
    expect(report.overdue[0]).toMatchObject({ kind: "loop", path: "loops.md", line: 7, area: "home" });
  });

  test("the horizon is configurable", () => {
    expect(today(buildSnapshot(vault()), "2026-12-07", 15).upcoming.map((i) => i.id)).toEqual(["R-001", "R-002"]);
  });

  test("an invalid report date is rejected", () => {
    expect(() => today(buildSnapshot(vault()), "2026-13-01")).toThrow();
  });

  test("daysBetween crosses months, years and leap days", () => {
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2); // DST change in many zones: irrelevant here
  });
});

describe("derive", () => {
  test("is deterministic and lists the core files", () => {
    const a = derive(buildSnapshot(vault()), { date: "2026-12-07" });
    const b = derive(buildSnapshot(vault()), { date: "2026-12-07" });
    expect([...a.keys()]).toEqual(["README.md", "index.json", "issues.json", "today.json"]);
    expect([...a]).toEqual([...b]);
    expect(JSON.parse(a.get("today.json") ?? "").date).toBe("2026-12-07");
  });

  test("rejects duplicate and unsafe paths", () => {
    const snap = buildSnapshot(vault());
    const twice = () => new Map([["x.json", "{}"]]);
    expect(() => derive(snap, { date: "2026-12-07" }, [twice, twice])).toThrow("two derivations");
    expect(() => derive(snap, { date: "2026-12-07" }, [() => new Map([["../x", ""]])])).toThrow("unsafe");
  });
});

test("missing and detached registry rows cannot silently clear the agenda", () => {
  const files = vault();
  const path = vaultPath("loops.md");
  const original = files.get(path) ?? "";
  const codes = () => buildSnapshot(files).issues.map((i) => i.code);
  files.set(path, original.replace("| L-002", "\n| L-002"));
  expect(codes()).toContain("registry.orphan-row");
  files.set(path, original.replace("L-002", "L-001"));
  expect(codes()).toContain("registry.duplicate-id");
  files.set(path, original.slice(original.indexOf("| id")));
  expect(codes()).toContain("registry.missing-core");
  files.delete(path);
  expect(codes()).toContain("registry.missing-core");
  files.set(path, `${original}\n\n~~~md\n| L-005 | Example | done | 2026-01-01 | home |\n~~~`);
  expect(codes()).not.toContain("registry.orphan-row");
});
