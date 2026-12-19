import { describe, expect, test } from "bun:test";
import type { Agenda, AgendaItem } from "@lares/core";
import { boardColumns, monthGrid, sourceKind, visibleItems } from "../src/lib/agenda-model.ts";

const item = (over: Partial<AgendaItem> & { key: string; date: string }): AgendaItem => ({
  source: { kind: "registry", name: "loops", field: "review" },
  path: "loops.md" as AgendaItem["path"],
  line: 3,
  id: "",
  title: over.key,
  open: true,
  ...over,
});

describe("agenda board", () => {
  test("open items go to time columns; recurring items show once; done items are counted", () => {
    const result: Agenda = {
      overdue: [item({ key: "late", date: "2026-11-30", status: "open" })],
      items: [
        item({ key: "now", date: "2026-12-08" }),
        item({ key: "soon", date: "2026-12-14" }),
        item({ key: "later", date: "2026-12-15" }),
        item({ key: "night@2026-12-09", date: "2026-12-09", recurrence: "weekly" }),
        item({ key: "night@2026-12-16", date: "2026-12-16", recurrence: "weekly" }),
        item({ key: "finished", date: "2026-12-10", status: "done", open: false }),
      ],
    };
    const { columns, done } = boardColumns(result, "2026-12-08");
    expect(columns.map((c) => [c.id, c.items.map((i) => i.key)])).toEqual([
      ["overdue", ["late"]],
      ["today", ["now"]],
      ["week", ["soon", "night@2026-12-09"]],
      ["later", ["later"]],
    ]);
    expect(done).toBe(1);
  });

  test("source kinds", () => {
    expect(sourceKind(item({ key: "a", date: "2026-01-01" }))).toBe("loop");
    expect(
      sourceKind(item({ key: "a", date: "2026-01-01", source: { kind: "dataset", name: "events", field: "date" } })),
    ).toBe("event");
    expect(
      sourceKind(item({ key: "a", date: "2026-01-01", source: { kind: "dataset", name: "car.costs", field: "d" } })),
    ).toBe("other");
  });
});

describe("month grid", () => {
  test("whole weeks from the week start", () => {
    const monday = monthGrid("2026-12", "monday");
    expect(monday[0]?.[0]).toBe("2026-11-30");
    expect(monday.at(-1)?.at(-1)).toBe("2027-01-03");
    expect(monday.length).toBe(5);
    const sunday = monthGrid("2026-12", "sunday");
    expect(sunday[0]?.[0]).toBe("2026-11-29");
    expect(sunday.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid("2026-02", "monday").length).toBe(5);
    expect(monthGrid("2026-08", "monday").length).toBe(6);
  });
});

test("closed items are opt-in across views, keeping one board card per recurring series", () => {
  const date = "2026-12-08";
  const closed = ["done", "dismissed", "dropped"].map((status) => item({ date, key: status, status, open: false }));
  const weekly = [date, "2026-12-15"].map((day) => item({ date: day, key: `event@${day}`, recurrence: "weekly" }));
  expect(visibleItems(closed, false)).toEqual([]);
  const items = [...weekly, ...closed];
  expect(visibleItems(items, false)).toEqual(weekly);
  expect(visibleItems(items, true)).toEqual(items);
  const board = (show: boolean) => boardColumns({ items, overdue: [] }, date, show).columns.flatMap((c) => c.items);
  expect(board(false)).toEqual([weekly[0]]);
  expect(board(true)).toEqual([weekly[0], ...closed]);
});
