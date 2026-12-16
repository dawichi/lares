import { describe, expect, test } from "bun:test";
import { type AgendaItem, buildSnapshot, contextEntries, vaultPath } from "@lares/core";
import { dailyAgenda, inboxNotes, lookupTickets, ticketSets } from "../src/lib/daily-model.ts";

const item = (key: string, date: string, over: Partial<AgendaItem> = {}): AgendaItem => ({
  key,
  date,
  source: { kind: "registry", name: "reminders", field: "due" },
  path: "reminders.md" as AgendaItem["path"],
  line: 3,
  id: "",
  title: key,
  open: true,
  ...over,
});

const descriptor = (name: string, path: string, fields: readonly string[]) =>
  JSON.stringify({
    name,
    path,
    schema: {
      fields: fields.map((f) => ({
        name: f,
        type: f === "checked" ? "date" : "string",
        constraints: { required: f !== "url" },
      })),
      primaryKey: "id",
    },
  });

const TICKET_FIELDS = ["id", "title", "status", "url", "checked"];

describe("daily agenda", () => {
  test("late reviews are follow-ups, other late items are past due, a series appears once", () => {
    const loop = { kind: "registry", name: "loops", field: "review" } as const;
    const day = dailyAgenda(
      {
        overdue: [item("review", "2026-12-01", { source: loop }), item("bill", "2026-12-02")],
        items: [
          item("night@2026-12-08", "2026-12-08", { recurrence: "daily" }),
          item("night@2026-12-09", "2026-12-09", { recurrence: "daily" }),
          item("walk@2026-12-09", "2026-12-09", { recurrence: "daily" }),
          item("walk@2026-12-10", "2026-12-10", { recurrence: "daily" }),
          item("finished", "2026-12-08", { open: false }),
          item("soon", "2026-12-10"),
        ],
      },
      "2026-12-08",
    );
    expect(day.today.map((i) => i.key)).toEqual(["night@2026-12-08"]);
    expect(day.pastDue.map((i) => i.key)).toEqual(["bill"]);
    expect(day.followUps.map((i) => i.key)).toEqual(["review"]);
    expect(day.upcoming.map((i) => i.key)).toEqual(["walk@2026-12-09", "soon"]);
  });
});

describe("tickets", () => {
  const files = new Map([
    [
      vaultPath(".lares/schemas/datasets/work.resource.json"),
      descriptor("work", "areas/work/data/work.csv", TICKET_FIELDS),
    ],
    [
      vaultPath("areas/work/data/work.csv"),
      [
        "id,title,status,url,checked",
        "A-9,Old export,done,,2026-12-01",
        "A-10,Print proof,todo,,2026-12-08",
        "A-2,Dark preview,todo,,2026-12-07",
        "A-3,Raise contrast,in-progress,,2026-12-08",
        "A-4,Broken row,,,2026-12-08",
      ].join("\n"),
    ],
    [
      vaultPath(".lares/schemas/datasets/concert-tickets.resource.json"),
      descriptor("concert-tickets", "areas/fun/data/concerts.csv", ["id", "venue"]),
    ],
    [vaultPath("areas/fun/data/concerts.csv"), "id,venue\n1,Hall"],
  ]);
  const snapshot = buildSnapshot(files);
  const sets = ticketSets(snapshot, contextEntries(snapshot, files));
  const [set] = sets;

  test("tracker datasets are found, active work first, with accurate counts", () => {
    expect(sets.map((s) => [s.name, s.label, s.invalid])).toEqual([["work", "Work", 1]]);
    expect(set?.tickets.map((t) => [t.id, t.current])).toEqual([
      ["A-3", true],
      ["A-2", true],
      ["A-10", true],
      ["A-9", false],
    ]);
  });

  test("a lookup also finds finished tickets and reads hyphens as spaces", () => {
    if (set === undefined) throw new Error("no ticket set");
    expect(lookupTickets(set, "").map((t) => t.id)).toEqual(["A-3", "A-2", "A-10"]);
    expect(lookupTickets(set, "export").map((t) => t.id)).toEqual(["A-9"]);
    expect(lookupTickets(set, "in progress").map((t) => t.id)).toEqual(["A-3"]);
    expect(lookupTickets(set, "a-10").map((t) => t.id)).toEqual(["A-10"]);
    expect(lookupTickets(set, "nothing")).toEqual([]);
  });
});

describe("inbox", () => {
  test("only eligible notes directly in knowledge/inbox are listed", () => {
    const files = new Map([
      [vaultPath("knowledge/inbox/idea.md"), "# An *idea*\nTry [this](x.md)."],
      [vaultPath("knowledge/inbox/README.md"), "# Inbox"],
      [vaultPath("knowledge/inbox/secret.md"), "---\naudience: private\n---\n# Secret"],
      [vaultPath("knowledge/inbox/private/x.md"), "# Hidden"],
      [vaultPath("knowledge/filed.md"), "# Filed"],
      [vaultPath("sources/_drop/raw.md"), "# Raw"],
    ]);
    expect(inboxNotes(contextEntries(buildSnapshot(files), files))).toEqual([
      { path: "knowledge/inbox/idea.md", title: "An idea", snippet: "Try this." },
    ]);
  });
});

test("a ticket marked private is neither listed nor counted", () => {
  const files = new Map([
    [
      vaultPath(".lares/schemas/datasets/work.resource.json"),
      descriptor("work", "areas/work/data/work.csv", [...TICKET_FIELDS, "private"]),
    ],
    [
      vaultPath("areas/work/data/work.csv"),
      "id,title,status,url,checked,private\nA-1,Shown,todo,,2026-12-08,no\nA-2,Hidden,todo,,2026-12-08,yes",
    ],
  ]);
  const snapshot = buildSnapshot(files);
  const [set] = ticketSets(snapshot, contextEntries(snapshot, files));
  expect(set?.tickets.map((t) => t.id)).toEqual(["A-1"]);
});

describe("tickets kept as typed notes", () => {
  const note = (front: string) => `---\n${front}\n---\n# Heading\nBody.\n`;
  const files = new Map([
    [vaultPath(".lares/schemas/types/ticket.schema.json"), JSON.stringify({ type: "object", required: ["type"] })],
    [vaultPath(".lares/schemas/types/client.schema.json"), JSON.stringify({ type: "object", required: ["type"] })],
    [
      vaultPath("areas/work/eng-2.md"),
      note(
        "type: ticket\nid: ENG-2\ntitle: Raise contrast\nstatus: in-progress\nupdated: 2026-12-08\nurl: https://example.atlassian.net/browse/ENG-2",
      ),
    ],
    [vaultPath("areas/work/eng-1.md"), note("type: ticket\nid: ENG-1\ntitle: Old export\nstatus: done")],
    [vaultPath("areas/work/eng-3.md"), note("type: ticket\nid: ENG-3\ntitle: Hidden\nstatus: open\nprivate: true")],
    [vaultPath("areas/work/private/eng-4.md"), note("type: ticket\nid: ENG-4\ntitle: Hidden too\nstatus: open")],
    [vaultPath("areas/work/eng-5.md"), note("type: ticket\nid: ENG-5\ntitle: No status")],
    [vaultPath("clients/acme.md"), note("type: client\ntitle: Acme\nstatus: active")],
  ]);
  const snapshot = buildSnapshot(files);
  const sets = ticketSets(snapshot, contextEntries(snapshot, files));

  test("a ticket-type note with a status is listed, and private notes and other types are not", () => {
    expect(sets.map((s) => [s.kind, s.name, s.label])).toEqual([["notes", "ticket", "Ticket notes"]]);
    expect(sets[0]?.tickets.map((t) => [t.id, t.current, t.path, t.url, t.checked])).toEqual([
      ["ENG-2", true, "areas/work/eng-2.md", "https://example.atlassian.net/browse/ENG-2", "2026-12-08"],
      ["ENG-1", false, "areas/work/eng-1.md", "", ""],
    ]);
  });

  test("the lookup finds them like tracker rows", () => {
    const [set] = sets;
    if (set === undefined) throw new Error("no ticket set");
    expect(lookupTickets(set, "").map((t) => t.id)).toEqual(["ENG-2"]);
    expect(lookupTickets(set, "export").map((t) => t.id)).toEqual(["ENG-1"]);
  });
});
