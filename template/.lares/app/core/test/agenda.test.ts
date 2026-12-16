import { describe, expect, test } from "bun:test";
import {
  agenda,
  buildSnapshot,
  jsonSchemaAgenda,
  kanban,
  occurrences,
  readAnnotation,
  reservedNameCollisions,
  type VaultPath,
  vaultPath,
} from "../src/index.ts";

describe("recurrence", () => {
  test("weekly steps 7 days from the first date, never before it", () => {
    expect(occurrences("2026-10-06", "weekly", "2026-12-01", "2026-12-20")).toEqual([
      "2026-12-01",
      "2026-12-08",
      "2026-12-15",
    ]);
    expect(occurrences("2026-12-10", "weekly", "2026-12-01", "2026-12-20")).toEqual(["2026-12-10", "2026-12-17"]);
    expect(occurrences("2027-01-01", "weekly", "2026-12-01", "2026-12-20")).toEqual([]);
  });

  test("monthly keeps the day, or the month's last day when shorter (and returns to the 31st)", () => {
    expect(occurrences("2026-01-31", "monthly", "2026-01-01", "2026-05-31")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
    ]);
    expect(occurrences("2027-12-31", "monthly", "2028-02-01", "2028-02-29")).toEqual(["2028-02-29"]);
  });

  test("yearly: 29 February falls on 28 February in common years", () => {
    expect(occurrences("2024-02-29", "yearly", "2025-01-01", "2028-12-31")).toEqual([
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
    ]);
    expect(occurrences("1990-03-14", "yearly", "2026-12-07", "2027-12-31")).toEqual(["2027-03-14"]);
  });
});

describe("the annotation", () => {
  const shapes = {
    due: { kind: "date" as const },
    repeat: { kind: "string" as const, enum: ["yearly", "weekly"] },
    every: { kind: "string" as const, enum: ["yearly", "daily"] },
    at: { kind: "string" as const, pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
    title: { kind: "string" as const },
    state: { kind: "string" as const, enum: ["todo", "doing", "done"] },
    count: { kind: "other" as const },
  };
  const shapeOf = (n: string) => shapes[n as keyof typeof shapes];

  test("a full annotation is read with its status columns", () => {
    expect(readAnnotation("due", { label: "title", status: "state", open: ["todo", "doing"] }, shapeOf)).toEqual({
      source: {
        field: "due",
        label: "title",
        status: "state",
        open: ["todo", "doing"],
        statuses: ["todo", "doing", "done"],
      },
      problems: [],
    });
  });

  test("every rule is checked", () => {
    const problems = (field: string, value: unknown) => readAnnotation(field, value, shapeOf).problems;
    expect(problems("title", { label: "title" })).toEqual([
      'Field "title": lares:agenda is only allowed on a date or datetime field',
    ]);
    expect(problems("due", "yes")).toContain('Field "due": lares:agenda must be an object');
    expect(problems("due", {})).toContain('Field "due": lares:agenda needs "label"');
    expect(problems("due", { label: "nope" })).toContain(
      'Field "due": lares:agenda.label names an unknown field "nope"',
    );
    expect(problems("due", { label: "count" })).toContain(
      'Field "due": lares:agenda.label: "count" must be a string field',
    );
    expect(problems("due", { label: "title", status: "title", open: ["x"] })).toContain(
      'Field "due": lares:agenda.status: "title" must have an enum',
    );
    expect(problems("due", { label: "title", status: "state" })).toContain(
      'Field "due": lares:agenda needs "open" (the status values that still need attention)',
    );
    expect(problems("due", { label: "title", status: "state", open: ["later"] })).toContain(
      'Field "due": lares:agenda.open: "later" is not a status value',
    );
    expect(problems("due", { label: "title", colour: "red" })).toContain(
      'Field "due": lares:agenda has an unknown key "colour"',
    );
  });

  test("JSON Schema: any unknown lares:* keyword anywhere is an error; agenda only on top-level properties", () => {
    const schema = {
      type: "object",
      "lares:view": {},
      properties: {
        title: { type: "string" },
        when: { type: "string", format: "date-time", "lares:agenda": { label: "title" } },
        nested: {
          type: "object",
          properties: { d: { type: "string", format: "date", "lares:agenda": { label: "x" } } },
        },
      },
    };
    const { sources, problems } = jsonSchemaAgenda(schema);
    expect(sources).toEqual([{ field: "when", label: "title" }]);
    expect(problems).toEqual([
      '/lares:view: unknown keyword "lares:view"',
      "/properties/nested/properties/d/lares:agenda: lares:agenda is only allowed on a top-level property",
    ]);
  });
});

function vault(extra: Record<string, string> = {}): Map<VaultPath, string> {
  const files: Record<string, string> = {
    ".lares/schemas/datasets/events.resource.json": JSON.stringify({
      name: "events",
      path: "events.csv",
      schema: {
        fields: [
          { name: "id", type: "string" },
          { name: "date", type: "date", "lares:agenda": { label: "title", time: "time", recurrence: "repeat" } },
          { name: "time", type: "string", constraints: { pattern: "([01][0-9]|2[0-3]):[0-5][0-9]" } },
          { name: "title", type: "string" },
          { name: "repeat", type: "string", constraints: { enum: ["yearly", "monthly", "weekly"] } },
        ],
        primaryKey: "id",
      },
    }),
    "events.csv": [
      "id,date,time,title,repeat",
      "E-1,2026-12-15,09:30,Dentist,",
      "E-2,2026-10-06,19:00,Game night,weekly",
      "E-3,2026-12-15,08:00,Early call,",
      "E-4,2026-12-16,9:30,Bad time,",
      "E-5,2026-12-16,,Bad repeat,daily",
      "E-6,2026-11-01,,Past event,",
    ].join("\n"),
    ".lares/schemas/types/appointment.schema.json": JSON.stringify({
      type: "object",
      properties: {
        title: { type: "string" },
        when: { type: "string", format: "date-time", "lares:agenda": { label: "title" } },
      },
    }),
    "areas/home/hidden.md":
      "---\ntype: appointment\nprivate: true\ntitle: Hidden visit\nwhen: 2026-12-18T10:15:00+05:00\n---\n",
    "areas/home/vet.md": "---\ntype: appointment\ntitle: Vet visit\nwhen: 2026-12-18T10:15:00+05:00\n---\n",
    ".lares/schemas/registries/tasks.schema.json": JSON.stringify({
      type: "object",
      properties: {
        title: { type: "string" },
        state: { enum: ["todo", "doing", "done"] },
        due: {
          type: "string",
          format: "date",
          "lares:agenda": { label: "title", status: "state", open: ["todo", "doing"] },
        },
      },
    }),
    "tasks.md": [
      "---",
      "type: registry",
      "schema: tasks",
      "---",
      "| id | title | state | due |",
      "|---|---|---|---|",
      "| T-1 | Late task | todo | 2026-12-01 |",
      "| T-2 | Done late task | done | 2026-12-02 |",
      "| T-3 | Doing soon | doing | 2026-12-16 |",
    ].join("\n"),
    ...extra,
  };
  return new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t]));
}

describe("agenda", () => {
  const snapshot = buildSnapshot(vault());
  const result = agenda(snapshot, { today: "2026-12-07", from: "2026-12-07", to: "2026-12-20" });
  const line = (i: { date: string; time?: string; title: string }) => `${i.date} ${i.time ?? "--:--"} ${i.title}`;

  test("every source, by date then time; recurrence expanded; invalid values skipped", () => {
    expect(result.items.map(line)).toEqual([
      "2026-12-08 19:00 Game night",
      "2026-12-15 08:00 Early call",
      "2026-12-15 09:30 Dentist",
      "2026-12-15 19:00 Game night",
      "2026-12-16 --:-- Doing soon",
      "2026-12-18 10:15 Vet visit",
    ]);
  });

  test("a datetime keeps its wall-clock time; the offset is ignored", () => {
    const vet = result.items.find((i) => i.title === "Vet visit");
    expect(vet).toMatchObject({ date: "2026-12-18", time: "10:15", source: { kind: "note", name: "appointment" } });
  });

  test("overdue: open, status-bearing, non-recurring, before today; a past event without status is not overdue", () => {
    expect(result.overdue.map((i) => i.title)).toEqual(["Late task"]);
    expect(result.overdue[0]).toMatchObject({ path: "tasks.md", line: 7, id: "T-1", status: "todo", open: true });
  });

  test("items carry their source, line and id", () => {
    expect(result.items[1]).toMatchObject({
      source: { kind: "dataset", name: "events", field: "date" },
      path: "events.csv",
      line: 4,
      id: "E-3",
      open: true,
    });
    expect(result.items[0]?.recurrence).toBe("weekly");
  });

  test("kanban: status-bearing records by status, in schema order", () => {
    expect(
      kanban(snapshot).map((b) => ({
        name: b.name,
        columns: b.columns.map((c) => [c.status, c.items.map((i) => i.id)]),
      })),
    ).toEqual([
      {
        name: "tasks",
        columns: [
          ["todo", ["T-1"]],
          ["doing", ["T-3"]],
          ["done", ["T-2"]],
        ],
      },
    ]);
  });

  test("dates must be calendar dates", () => {
    expect(() => agenda(snapshot, { today: "2026-02-30", from: "2026-12-07", to: "2026-12-08" })).toThrow();
  });
});

test("reserved names: core's files are in the lock; a user's file with a reserved name is a collision", () => {
  const paths = [
    ".lares/schemas/datasets/events.resource.json",
    ".lares/schemas/registries/loops.schema.json",
    ".lares/schemas/datasets/trips.resource.json",
  ];
  expect(reservedNameCollisions(paths, new Set([".lares/schemas/registries/loops.schema.json"]))).toEqual([
    ".lares/schemas/datasets/events.resource.json",
  ]);
  expect(reservedNameCollisions(paths, new Set(paths))).toEqual([]);
});
