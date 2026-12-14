import { expect, test } from "bun:test";
import { todayCommand } from "../src/today.ts";
import { fullVault, write } from "./git-vault.ts";

test("text output preserves event times and separates soft reviews", async () => {
  const { dir, cleanup } = fullVault();
  try {
    write(
      dir,
      "reminders.md",
      "---\ntype: registry\nschema: reminders\n---\n| id | date | title | status | area | source |\n|---|---|---|---|---|---|\n| R-001 | 2026-12-01 | Submit | pending | home | Robin |\n",
    );
    write(dir, "events.csv", "id,date,time,title,repeat,area,source\nE-001,2026-12-07,09:30,Dentist,,home,Robin\n");
    write(
      dir,
      "loops.md",
      "---\ntype: registry\nschema: loops\n---\n| id | title | status | opened | review | area | source |\n|---|---|---|---|---|---|---|\n| L-001 | Check | waiting | 2026-12-01 | 2026-12-03 | home | Robin |\n",
    );
    const { out } = await todayCommand({ vault: dir, json: false, date: "2026-12-07" });
    expect(out).toContain("2026-12-07 09:30");
    expect(out).toContain("To review (1)");
    expect(out).toContain("Overdue (1)");
  } finally {
    cleanup();
  }
}, 30000);
