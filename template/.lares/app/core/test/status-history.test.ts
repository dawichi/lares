import { describe, expect, test } from "bun:test";
import {
  accumulatesHistory,
  buildSnapshot,
  DATED_STRONG,
  HISTORY_GUIDE,
  ISSUE_CODES,
  LONG_LINES,
  statusHistoryIssues,
  statusHistorySignals,
  type VaultPath,
  vaultPath,
} from "../src/index.ts";

const STATUS_SCHEMA = await Bun.file(new URL("../../../schemas/types/status.schema.json", import.meta.url)).text();

const FRONT = "---\ntype: status\narea: garden\nupdated: 2026-12-01\nsummary: The garden plan.\n---\n";

const note = (body: string, area = "garden") =>
  new Map<VaultPath, string>([[vaultPath(`areas/${area}/status.md`), `${FRONT}${body}`]]);

const days = (n: number, text = "Meeting about the greenhouse.") =>
  Array.from({ length: n }, (_, i) => `- 2026-11-${String(i + 1).padStart(2, "0")}: ${text}`).join("\n");

const prose = (n: number) =>
  Array.from({ length: n }, (_, i) => `Line ${i} of plain prose about the garden.`).join("\n");

const hint = (body: string, area?: string) => statusHistoryIssues(note(body, area));

describe("status.accumulated-history", () => {
  test("is in the issue catalog and is a warning that cites the first dated entry", () => {
    expect(Object.keys(ISSUE_CODES)).toContain("status.accumulated-history");
    const body = `# Garden\n\nCurrent plan: raised beds.\n\n${days(DATED_STRONG)}\n`;
    const [found, ...rest] = hint(body);
    expect(rest).toEqual([]);
    expect(found?.code).toBe("status.accumulated-history");
    expect(found?.severity).toBe("warning");
    expect(`${found?.path}`).toBe("areas/garden/status.md");
    // Lines 1-6 are the frontmatter; the body starts at line 7 and the first entry is its 5th line.
    expect(found?.line).toBe(11);
    expect(found?.message).toContain("20 dated entries");
    expect(found?.message).toContain("areas/garden/history.md");
    expect(found?.message).toContain(HISTORY_GUIDE);
    expect(found?.message).toContain("Nothing is moved automatically");
  });

  test("never echoes the note's text", () => {
    const found = hint(`# Garden\n\n${days(DATED_STRONG, "SECRET-TOPIC with a name")}\n`);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).not.toContain("SECRET-TOPIC");
  });

  test("a short dated catalogue is not enough evidence of a log", () => {
    expect(hint(days(12, "Book · read"))).toEqual([]);
  });

  test("one fewer than the strong threshold stays quiet unless the page is long or marked", () => {
    expect(hint(`# Garden\n\n${days(DATED_STRONG - 1)}\n`)).toEqual([]);
  });

  test("a few dated entries need a second signal: a long page or struck-through and superseded lines", () => {
    expect(hint(`${days(4)}\n${prose(LONG_LINES)}\n`)).toHaveLength(1);
    expect(hint(`${days(3)}\n${prose(LONG_LINES + 50)}\n`)).toEqual([]);
    const marked = "~~Option A~~ was dropped.\nThe old plan is superseded by the new one.\n~~Open question~~ answered.";
    expect(hint(`${days(4)}\n${marked}\n`)).toHaveLength(1);
    expect(hint(`${days(3)}\n${marked}\n`)).toEqual([]);
    const [found] = hint(`${days(4)}\n${marked}\n`);
    expect(found?.message).toContain("3 lines struck through or marked superseded");
  });

  test("a long note of prose, or one with a single strikethrough, stays quiet", () => {
    expect(hint(`# Garden\n\n${prose(600)}\n`)).toEqual([]);
    expect(hint(`${prose(30)}\nWe dropped ~~the pond~~ for now.\n`)).toEqual([]);
    expect(hint(`${days(4)}\nWe dropped ~~the pond~~ for now.\n`)).toEqual([]);
    expect(hint(`${prose(30)}\n~~a~~\n~~b~~\n~~c~~\n~~d~~\n`)).toEqual([]);
  });

  test("dates in tables, code and comments are not entries", () => {
    const rows = Array.from(
      { length: 30 },
      (_, i) => `| Topic ${i} | Raised beds | 2026-11-${String((i % 28) + 1).padStart(2, "0")} | none |`,
    );
    const table = ["| Topic | Now | Since | Replaced |", "| --- | --- | --- | --- |", ...rows].join("\n");
    expect(hint(`# Garden\n\n## Decisions in force\n\n${table}\n`)).toEqual([]);
    const bare = [
      "Topic | Now | Since",
      "--- | --- | ---",
      ...Array.from(
        { length: 30 },
        (_, i) => `Topic ${i} | Raised beds | 2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
      ),
    ].join("\n");
    expect(hint(`${bare}\n`)).toEqual([]);
    const fence = `\`\`\`\n${days(20)}\n\`\`\``;
    expect(hint(`${fence}\n`)).toEqual([]);
    expect(hint(`~~~yaml\n${days(20)}\n~~~\n`)).toEqual([]);
    expect(hint(`<!--\n${days(20)}\n-->\n`)).toEqual([]);
    expect(hint(`Inline \`${"2026-11-01 ".repeat(20)}\` code.\n`)).toEqual([]);
  });

  test("a fence closed by its own marker ends: entries after it count again", () => {
    expect(hint(`\`\`\`\ncode\n\`\`\`\n${days(DATED_STRONG)}\n`)).toHaveLength(1);
  });

  test("a date inside a sentence is not an entry; a leading or heading date is", () => {
    const inside = Array.from(
      { length: 20 },
      (_, i) => `- Decision taken on 2026-11-${String((i % 28) + 1).padStart(2, "0")} stays.`,
    );
    expect(hint(`${inside.join("\n")}\n`)).toEqual([]);
    const forms = [
      "2026-11-01 plain line",
      "- 2026-11-02: item",
      "* **2026-11-03** bold",
      "1. 2026-11-04 numbered",
      "- [x] 2026-11-05 task",
      "- [2026-11-06] bracket",
      "- (2026-11-07) paren",
      "## Team (2026-11-08)",
      "### 2026-11-09",
    ];
    expect(hint(`${days(11)}\n${forms.join("\n")}\n`)).toHaveLength(1);
    expect(hint(`${days(11)}\n${forms.slice(0, 7).join("\n")}\n`)).toEqual([]);
    expect(statusHistorySignals(forms.join("\n")).dated).toBe(9);
  });

  test("an impossible date is not a date", () => {
    const bad = Array.from({ length: 20 }, () => "- 2026-13-45: not a date").join("\n");
    expect(hint(`${bad}\n`)).toEqual([]);
  });

  test("only areas/<area>/status.md is checked", () => {
    const body = `${days(DATED_STRONG)}\n`;
    const files = new Map<VaultPath, string>([
      [vaultPath("areas/garden/history.md"), body],
      [vaultPath("areas/garden/pages/overview.md"), body],
      [vaultPath("knowledge/status.md"), body],
      [vaultPath("areas/a/b/status.md"), body],
      [vaultPath("areas/pond/status.md"), `${FRONT}${body}`],
    ]);
    expect(statusHistoryIssues(files).map((i) => `${i.path}`)).toEqual(["areas/pond/status.md"]);
  });

  test("a note whose frontmatter cannot be read is left to the contract check", () => {
    const broken = new Map<VaultPath, string>([
      [vaultPath("areas/garden/status.md"), `---\nnot closed\n${days(DATED_STRONG)}\n`],
    ]);
    expect(statusHistoryIssues(broken)).toEqual([]);
  });

  test("a note with CRLF line endings counts the same", () => {
    const text = `${days(DATED_STRONG)}\n`.replaceAll("\n", "\r\n");
    expect(hint(text)).toHaveLength(1);
  });

  test("buildSnapshot reports it with the other issues and it never raises an error", () => {
    const files = note(`${days(DATED_STRONG)}\n`);
    files.set(vaultPath(".lares/schemas/types/status.schema.json"), STATUS_SCHEMA);
    const snapshot = buildSnapshot(files);
    const found = snapshot.issues.filter((i) => i.code === "status.accumulated-history");
    expect(found).toHaveLength(1);
    expect(snapshot.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  test("a rewritten current-state note with a decisions-in-force table and a history sibling is quiet", () => {
    const body = [
      "# Garden",
      "",
      "Raised beds on the south side. Greenhouse bought; assembly waits on the base.",
      "",
      "## Decisions in force",
      "",
      "| Topic | Now | Since | Replaced |",
      "| --- | --- | --- | --- |",
      "| Beds | Raised cedar beds | 2026-11-20 (D-004) | Ground beds (2026-11-02) |",
      "| Water | Drip line | 2026-11-24 (D-006) | Hand watering |",
      "",
      "## Open questions",
      "",
      "- Who builds the base? Waiting on the quote (L-012).",
      "",
      "Dated changes: [history.md](history.md).",
    ].join("\n");
    const files = new Map<VaultPath, string>([
      ...note(body),
      [vaultPath("areas/garden/history.md"), `# History\n\n${days(40)}\n`],
    ]);
    expect(statusHistoryIssues(files)).toEqual([]);
  });
});

describe("accumulatesHistory", () => {
  const signals = (dated: number, marked: number, lines: number) => ({ dated, marked, lines });
  test("the exact rule", () => {
    expect(accumulatesHistory(signals(20, 0, 20))).toBe(true);
    expect(accumulatesHistory(signals(7, 0, 199))).toBe(false);
    expect(accumulatesHistory(signals(7, 0, 200))).toBe(true);
    expect(accumulatesHistory(signals(4, 3, 20))).toBe(true);
    expect(accumulatesHistory(signals(4, 2, 199))).toBe(false);
    expect(accumulatesHistory(signals(3, 50, 900))).toBe(false);
    expect(accumulatesHistory(signals(0, 50, 900))).toBe(false);
  });
});
