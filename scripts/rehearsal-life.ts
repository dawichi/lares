import { csv, type RehearsalOutput, title } from "./rehearsal-output.ts";

const FIXTURES = new URL("./fixtures/rehearsal/", import.meta.url);

const note = (heading: string, date: string, body: string) => `# ${heading}\n\n${body.trim()}\n\n(${date}, Robin)\n`;
const datedEntry = (date: string, heading: string, body: string) =>
  `## ${date} · ${heading}\n\n${body}\n\n(${date}, Robin)\n`;

/** External links in a note: chips in the dashboard (ADR 0020). Every address is fictional and never requested. */
const INKWEATHER_LINKS = `
## Links

- Source code: https://github.com/inkweather-demo/inkweather, and the [label contrast issue](https://github.com/inkweather-demo/inkweather/issues/42).
- Tickets live in the tracker, for example <https://linear.app/inkweather-demo/issue/INK-12/raise-contrast-on-phone-labels>. The side projects' Tickets tab mirrors them.
- Mockups: [palette screens](https://www.figma.com/design/AbC123/Inkweather-palettes). Reading notes: [colour references](https://www.notion.so/inkweather-demo/Colour-references-0123456789abcdef).
- A talk on contrast for small labels: https://www.youtube.com/watch?v=Ink0Contrst
- The [print shop's paper guide](https://paper.example.com/guide).
- The retired prototype: http://inkweather.example.net/
- Related: [paper tests](../../knowledge/craft/paper-tests.md) and the [Fogfold zine](fogfold.md).

(2026-12-08, Robin)
`;

export async function writeLife(out: RehearsalOutput) {
  const knowledge = (await Bun.file(new URL("knowledge.json", FIXTURES)).json()) as Record<string, string>;
  for (const [i, [slug, body]] of Object.entries(knowledge).entries()) {
    const date = new Date(Date.UTC(2025, 11, 6 + i * 9)).toISOString().slice(0, 10);
    out.put(`knowledge/${slug}.md`, note(title(slug.split("/")[1] ?? slug), date, body));
  }
  const journals = (await Bun.file(new URL("journals.json", FIXTURES)).json()) as Record<string, string[]>;
  const entry = (key: string, index: number) => {
    const body = journals[key]?.[index];
    if (!body) throw new Error(`Missing journal prose: ${key}/${index + 1}`);
    return body;
  };

  const reflections = [
    "A bounded week",
    "After-hours feedback",
    "Antes de elegir",
    "Test on scrap",
    "Invoice sent",
    "On the train",
    "Una semana llena",
    "References by scene",
    "Two versions",
    "Delivery checklist",
    "Una hora concreta",
    "Pencils by the kettle",
  ];
  for (const [i, heading] of reflections.entries()) {
    const date = new Date(Date.UTC(2025, 11 + i, 11 + (i % 7))).toISOString().slice(0, 10);
    out.put(`areas/journal/entries/${date}.md`, note(heading, date, entry("personal", i)));
  }
  out.status(
    "journal",
    "2026-11-15",
    "Personal reflections for each month of the rehearsal.",
    "# Personal journal\n\nMonthly reflections are in the [entries folder](entries). Several are written in Spanish.\n\nSee also [weekly review](../../knowledge/growth/weekly-review.md) and [ending the day](../../knowledge/growth/ending-the-day.md).\n",
  );

  const interviews = [
    [
      "rook",
      "Rookglass Editions",
      "staff illustrator",
      [
        ["2026-03-09", "Contact", "active"],
        ["2026-03-20", "Screen", "active"],
        ["2026-04-04", "Portfolio", "active"],
        ["2026-04-21", "Offer declined", "closed"],
      ],
    ],
    [
      "willow",
      "Willowspindle Press",
      "editorial illustrator",
      [
        ["2026-06-08", "Outreach", "active"],
        ["2026-06-19", "Screen paused", "waiting"],
        ["2026-07-14", "Follow-up", "waiting"],
        ["2026-08-03", "Process on hold", "waiting"],
      ],
    ],
    [
      "wren",
      "Wrenfoil Workshop",
      "learning materials illustrator",
      [
        ["2026-10-19", "Screen", "active"],
        ["2026-10-28", "Creative brief", "active"],
        ["2026-11-17", "Portfolio panel", "active"],
        ["2026-12-02", "Panel decision pending", "waiting"],
      ],
    ],
  ] as const;
  const interviewRows: string[][] = [];
  for (const [key, company, role, stages] of interviews) {
    const path = `areas/career/interviews/${key}.md`;
    out.put(
      path,
      `# ${company}\n\nRole: ${role}\n\n${stages.map(([date, stage], index) => datedEntry(date, stage, entry(key, index))).join("\n")}`,
    );
    for (const [date, stage, status] of stages) {
      interviewRows.push([
        `I-${String(interviewRows.length + 1).padStart(3, "0")}`,
        company,
        role,
        date,
        stage,
        status,
        path,
      ]);
    }
  }
  out.dataset(
    "career",
    "interviews",
    [
      ["id", "string"],
      ["company", "string"],
      ["role", "string"],
      ["date", "date"],
      ["stage", "string"],
      ["status", "string"],
      ["source", "string"],
    ],
    interviewRows,
  );
  out.status(
    "career",
    "2026-12-02",
    "Two interview processes on hold. One offer declined.",
    `# Career\n\nSearch for an illustration role with regular hours and room for freelance work.\n\n${interviews.map(([key, company, , stages]) => `- [${company}](interviews/${key}.md) · ${stages.at(-1)?.[1]}`).join("\n")}\n\nPrepare with [interview evidence](../../knowledge/career/interview-evidence.md) and the [role scorecard](../../knowledge/career/role-scorecard.md).\n`,
    ["Overview", "Pipeline", "Timeline", "Companies"],
  );

  const renovation = [
    ["2026-01-17", "Measure the extractor route"],
    ["2026-03-15", "Freestanding shelf"],
    ["2026-05-10", "Compare swatches"],
    ["2026-08-09", "Try the laundry layout"],
    ["2026-10-31", "Shelf tools"],
    ["2026-11-28", "Awaiting the extractor quote"],
  ];
  out.put(
    "areas/home/renovation.md",
    `# Renter-safe renovation\n\n${renovation.map(([date = "", heading = ""], i) => datedEntry(date, heading, entry("home", i))).join("\n")}\nSee [repair triage](../../knowledge/home/repair-triage.md) for what to escalate.\n`,
  );

  const sideProjects = [
    [
      "fogfold",
      "Fogfold zine",
      ["2026-02-14", "2026-06-07", "2026-10-18"],
      ["Caption test", "Spot illustration", "Bound dummy"],
    ],
    [
      "inkweather",
      "Inkweather palette tool",
      ["2026-03-27", "2026-08-05", "2026-11-12"],
      ["Phone labels", "Dark background", "Palette notes"],
    ],
  ] as const;
  for (const [i, [slug, heading, dates, headings]] of sideProjects.entries()) {
    out.put(
      `areas/side-projects/${slug}.md`,
      `# ${heading}\n\n${dates.map((date, j) => datedEntry(date, headings[j] ?? "", entry("side", 2 * j + i).replace(`${heading}: `, ""))).join("\n")}${slug === "inkweather" ? INKWEATHER_LINKS : ""}`,
    );
  }
  // Inkweather's tickets, synced by hand from its (fictional) tracker with the tracker's own CLI (ADR 0020,
  // the lares-trackers skill). Every key and address is invented and never requested.
  const ticket = (key: string, slug: string) => `https://linear.app/inkweather-demo/issue/${key}/${slug}`;
  out.dataset(
    "side-projects",
    "tickets",
    [
      ["id", "string"],
      ["title", "string"],
      ["status", "string"],
      ["url", "string"],
      ["checked", "date"],
    ],
    [
      ["INK-9", "Name saved palettes", "done", ticket("INK-9", "name-saved-palettes"), "2026-12-08"],
      [
        "INK-11",
        "Export a palette as CSS variables",
        "in-review",
        ticket("INK-11", "export-css-variables"),
        "2026-12-08",
      ],
      [
        "INK-12",
        "Raise contrast on phone labels",
        "in-progress",
        ticket("INK-12", "raise-contrast-on-phone-labels"),
        "2026-12-08",
      ],
      ["INK-14", "Preview on a dark background", "todo", ticket("INK-14", "preview-dark-background"), "2026-12-08"],
      ["INK-15", "Print proof checklist", "todo", ticket("INK-15", "print-proof-checklist"), "2026-12-08"],
    ],
  );
  out.status(
    "side-projects",
    "2026-12-08",
    "Print proofs pending for Fogfold and Inkweather. Four Inkweather tickets are open.",
    "# Side projects\n\n- [Fogfold zine](fogfold.md) · Print another bound dummy before sharing it.\n- [Inkweather palette tool](inkweather.md) · Check contrast on print proofs before calling the palette stable.\n\nThe Tickets tab mirrors Inkweather's tracker. Ask the agent to sync it: it checks each ticket with the tracker's own CLI and updates the [ticket list](data/tickets.csv).\n",
    ["Overview", "Tickets"],
  );

  const { captures, reviews } = (await Bun.file(new URL("captures-media.json", FIXTURES)).json()) as {
    captures: Record<string, string>;
    reviews: Record<string, string>;
  };
  for (const [i, [slug, body]] of Object.entries(captures).entries()) {
    out.put(`sources/_drop/2026-12-${String(Math.floor(i / 2) + 3).padStart(2, "0")}-${slug}.md`, `${body}\n`);
  }

  const media = [
    ["lanterns-of-vell", "Lanterns of Vell", "game", "2026-12-02", "playing", ""],
    ["tidewright", "Tidewright", "game", "2026-02-10", "finished", "4"],
    ["orchard-inc", "Orchard, Inc.", "game", "2026-05-03", "finished", "5"],
    ["paper-comets", "Paper Comets", "game", "2026-08-30", "backlog", ""],
    ["the-quiet-signal", "The Quiet Signal", "game", "2026-10-11", "backlog", ""],
    ["the-folded-orchard", "The Folded Orchard", "book", "2026-01-18", "finished", "5"],
    ["ash-letters", "Ash Letters", "book", "2026-04-09", "finished", "4"],
    ["maps-for-empty-rooms", "Maps for Empty Rooms", "book", "2026-07-23", "finished", "3"],
    ["a-window-of-salt", "A Window of Salt", "book", "2026-11-22", "finished", "4"],
    ["the-late-bell", "The Late Bell", "film", "2026-02-27", "finished", "4"],
    ["cabinet-of-moths", "Cabinet of Moths", "film", "2026-08-21", "finished", "5"],
    ["the-unlit-platform", "The Unlit Platform", "film", "2026-10-30", "finished", "4"],
  ] as const;
  for (const [slug, name, , date] of media) {
    const body = reviews[slug];
    if (body === undefined) throw new Error(`Missing media prose: ${slug}`);
    out.put(`areas/media-log/reviews/${slug}.md`, note(name, date, body));
  }
  out.dataset(
    "media-diary",
    "entries",
    [
      ["id", "string"],
      ["title", "string"],
      ["kind", "string"],
      ["date", "date"],
      ["source", "string"],
    ],
    media
      .filter(([, , kind]) => kind !== "game")
      .map(([slug, name, kind, date]) => [slug, name, kind, date, `areas/media-log/reviews/${slug}.md`]),
  );
  out.put(
    "areas/media-log/status.md",
    `---\ntype: status\narea: media-log\nupdated: 2026-12-02\nsummary: Playing Lanterns of Vell. Paper Comets and The Quiet Signal are in the backlog.\n---\n\n# Media log\n\n${media.map(([slug, name, kind, date, status, rating]) => `- ${date} · [${name}](reviews/${slug}.md) · ${kind} · ${status}${rating ? ` · ${rating}/5` : ""}`).join("\n")}\n\nThe [game catalog](data/games.csv) tracks platforms and purchases. The [books and films dataset](../media-diary/data/entries.csv) tracks finished works.\n`,
  );

  writeAgenda(out);
  out.status(
    "car",
    "2026-11-20",
    "Fuel and other costs through November. Check the wipers before the next long drive.",
    "# Car\n\n[Cost log](data/costs.csv) for the household hatchback. Keep the odometer reading with each fuel stop and the work description with each service. The ledger links to each cost row by ID.\n",
    ["Overview", "Costs", "Table"],
  );
  out.status(
    "hobby",
    "2026-11-15",
    "Nine purchases and returns recorded, including five games.",
    "# Hobby purchases\n\n[Purchase log](data/purchases.csv) for games, a controller, and other hardware. The carrying case row and its return show how a refund changes the net amount. Game purchases also link to the game catalog.\n",
  );
  view(out, "car-costs-by-kind", "Car costs by kind", "car", "car-costs", "kind", "sum", "amount_eur", "Costs");
  view(out, "hobby-spend-by-kind", "Hobby spend by kind", "hobby", "hobby-purchases", "kind", "sum", "amount_eur");
  view(
    out,
    "interview-activity",
    "Interview activity",
    "career",
    "career-interviews",
    "company",
    "count",
    "",
    "Companies",
  );
  view(out, "books-and-films", "Books and films finished", "media-log", "media-diary-entries", "kind", "count", "");
  declarativeViews(out);
}

/** Tables, stat tiles, a board and a chart by month (LARES-064): one of each kind, on area tabs. */
function declarativeViews(out: RehearsalOutput) {
  const put = (slug: string, yaml: string) => out.put(`.lares/views/${slug}.view.yaml`, yaml);
  put(
    "car-overview",
    `title: Car at a glance
description: The latest month's running costs against the month before, and the latest odometer reading.
placement: { area: car }
source:
  dataset: car-costs
stat:
  period: { field: date, unit: month, anchor: latest }
  tiles:
    - { label: Spent in the latest month, aggregate: sum, field: amount_eur, format: money, currency: EUR, compare: previous }
    - { label: Fill-ups in the latest month, aggregate: count, filter: [{ field: kind, equals: fuel }], compare: previous }
    - { label: Spent in total, aggregate: sum, field: amount_eur, format: money, currency: EUR, period: all }
    - { label: Odometer, aggregate: latest, field: odometer_km, by: date, format: integer, period: all }
`,
  );
  put(
    "car-costs-by-month",
    `title: Car costs by month
placement: { area: car, tab: Costs }
source:
  dataset: car-costs
chart:
  mark: bar
  encoding:
    x: { field: date, timeUnit: yearmonth, type: ordinal, title: null, axis: { format: "%b" } }
    y: { aggregate: sum, field: amount_eur, type: quantitative, title: Spent (EUR) }
    color: { value: primary }
`,
  );
  put(
    "car-cost-log",
    `title: Cost log
description: Every fuel stop, service and fee, newest first.
placement: { area: car, tab: Table }
source:
  dataset: car-costs
table:
  columns:
    - { field: date, format: date }
    - { field: kind, label: Kind }
    - { field: description, label: What }
    - { field: odometer_km, label: Odometer (km), format: integer }
    - { field: amount_eur, label: Amount, format: money, currency: EUR }
  sort: [{ field: date, order: desc }]
`,
  );
  put(
    "side-project-tickets",
    `title: Inkweather tickets
description: Synced by hand from the tracker; each card says when it was last checked.
placement: { area: side-projects, tab: Tickets }
source:
  dataset: side-projects-tickets
board:
  group: status
  columns: [todo, in-progress, in-review, done]
  title: title
  fields: [url, checked]
`,
  );
  put(
    "career-pipeline",
    `title: Pipeline
description: Each interview step by where it stands.
placement: { area: career, tab: Pipeline }
source:
  dataset: career-interviews
board:
  group: status
  columns: [active, waiting, closed]
  title: company
  subtitle: stage
  fields: [role, date]
  sort: { field: date, order: desc }
`,
  );
  put(
    "career-timeline",
    `title: Timeline
placement: { area: career, tab: Timeline }
source:
  dataset: career-interviews
table:
  columns:
    - { field: date, format: date }
    - { field: company, label: Company }
    - { field: stage, label: Step }
    - { field: status, label: Status }
  sort: [{ field: date, order: desc }]
  group: company
`,
  );
  put(
    "hobby-backlog",
    `title: Game backlog
description: Games bought and not finished yet, newest first.
placement: { area: hobby, tab: Backlog }
source:
  dataset: media-log.games
table:
  columns:
    - { field: title, label: Game }
    - { field: platform, label: Platform }
    - { field: status, label: Status }
    - { field: acquired, label: Bought, format: date }
    - { field: price_eur, label: Price, format: money, currency: EUR }
  filter: [{ field: status, in: [backlog, playing] }]
  sort: [{ field: acquired, order: desc }]
`,
  );
  put(
    "media-log-numbers",
    `title: Media log in numbers
placement: { area: media-log }
source:
  dataset: media-log.games
stat:
  tiles:
    - { label: In the backlog, aggregate: count, filter: [{ field: status, equals: backlog }] }
    - { label: Playing, aggregate: count, filter: [{ field: status, equals: playing }] }
    - { label: Spent on games, aggregate: sum, field: price_eur, format: money, currency: EUR }
    - { label: Average rating, aggregate: average, field: rating, format: number }
`,
  );
}

function view(
  out: RehearsalOutput,
  slug: string,
  name: string,
  area: string,
  dataset: string,
  field: string,
  aggregate: string,
  value: string,
  tab?: string,
) {
  out.put(
    `.lares/views/${slug}.view.yaml`,
    `title: ${name}\nplacement:\n  area: ${area}\n${tab === undefined ? "" : `  tab: ${tab}\n`}source:\n  dataset: ${dataset}\nchart:\n  mark: bar\n  encoding:\n    y: { field: ${field}, type: nominal, sort: "-x", title: null }\n    x: { aggregate: ${aggregate}, type: quantitative${value ? `, field: ${value}, title: Net cost (EUR)` : ", title: Entries"} }\n`,
  );
}

function writeAgenda(out: RehearsalOutput) {
  const loops = [
    ["Decide whether to renew the lease or move", "open", "2026-10-02", "2026-11-30", "home", "Lease ends 2027-08-31"],
    [
      "Finish Lanterns of Vell before buying another game",
      "waiting",
      "2026-11-20",
      "2027-01-15",
      "media-log",
      "Pause wishlist alerts",
    ],
    ["Get a quote for the bathroom extractor fan", "open", "2026-11-20", "2026-12-04", "home", "Ask about the duct"],
    ["Sort last year's receipts", "done", "2026-03-01", "2026-04-15", "finance-ledger", ""],
    [
      "Chase the Wrenfoil panel decision",
      "waiting",
      "2026-12-02",
      "2026-12-15",
      "career",
      "Ask when to expect a reply",
    ],
    [
      "Close the Willowspindle thread",
      "waiting",
      "2026-08-03",
      "2026-12-05",
      "career",
      "Leave contact details in career log",
    ],
    ["Sequence the portfolio for staff roles", "open", "2026-11-30", "2026-12-13", "career", ""],
    ["Rookglass evening calls", "dropped", "2026-04-21", "2026-04-25", "career", "Declined the role"],
    [
      "Order a second Fogfold proof",
      "open",
      "2026-10-18",
      "2026-12-18",
      "side-projects",
      "Update the fold guide first",
    ],
    ["Retest Inkweather on a paper proof", "open", "2026-11-12", "2026-12-11", "side-projects", ""],
    [
      "Check cloud storage renewal",
      "open",
      "2026-11-29",
      "2026-12-06",
      "finance-ledger",
      "Review before the next charge",
    ],
    ["Ask Sam about increasing the utility buffer", "waiting", "2026-11-27", "2026-12-14", "finance-ledger", ""],
    ["Send the November proofing invoice", "open", "2026-12-01", "2026-12-09", "finance-ledger", ""],
    ["Check if the winter wipers streak", "open", "2026-10-16", "2026-12-17", "car", ""],
    ["File the late-November fuel slip", "open", "2026-11-24", "2026-12-03", "car", ""],
    ["Try the controller with the laptop", "open", "2026-11-20", "2026-12-21", "hobby", ""],
    ["Measure for a freestanding laundry shelf", "waiting", "2026-11-28", "2026-12-19", "home", "Check with Sam"],
    ["Clear voice memos from the capture inbox", "open", "2026-12-07", "2026-12-12", "journal", ""],
  ];
  out.registry(
    "loops",
    ["id", "title", "status", "opened", "review", "area", "source", "notes"],
    loops.map(([name = "", state = "", opened = "", review = "", area = "", notes = ""], i) => [
      `L-${String(i + 1).padStart(3, "0")}`,
      name,
      state,
      opened,
      review,
      area,
      "Robin",
      notes,
    ]),
  );
  out.registry(
    "reminders",
    ["id", "date", "title", "status", "area", "source"],
    [
      ["R-001", "2026-12-01", "Submit monthly utility meter reading", "pending", "home", "Mothwire bill"],
      ["R-002", "2026-12-20", "Renew the drawing-tablet warranty", "pending", "home", "Robin"],
      ["R-003", "2027-01-31", "File the Q4 freelance invoice summary", "pending", "finance-ledger", "Robin"],
      ["R-004", "2026-11-10", "Return the borrowed board game", "done", "media-log", "Robin"],
      ["R-005", "2026-12-10", "Print the next Inkweather contrast test", "pending", "side-projects", "Robin"],
      ["R-006", "2026-12-06", "Replace charger on the trip", "dismissed", "hobby", "Trip cancelled"],
      ["R-007", "2027-02-20", "Check battery before the long drive", "pending", "car", "Service receipt"],
      ["R-008", "2026-12-09", "Send Sam the split expenses total", "pending", "finance-ledger", "Robin"],
    ],
  );
  out.registry(
    "decisions",
    ["id", "date", "decision", "why", "area", "source"],
    [
      [
        "D-001",
        "2024-09-01",
        "Split rent and utilities 60/40 with Sam",
        "Proportional to income",
        "home",
        "Robin and Sam",
      ],
      [
        "D-002",
        "2026-06-12",
        "Buy games only on sale, at most one at a time",
        "Backlog kept growing",
        "media-log",
        "Robin",
      ],
      [
        "D-003",
        "2026-01-06",
        "Fund essentials from salary",
        "Freelance payments arrive unevenly",
        "finance-ledger",
        "Robin",
      ],
      [
        "D-004",
        "2026-03-03",
        "Keep a monthly reserve transfer before investing",
        "Protect cash for lease and annual bills",
        "finance-ledger",
        "Robin",
      ],
      [
        "D-005",
        "2026-07-25",
        "Show large car jobs separately from routine costs",
        "A single service distorts the monthly comparison",
        "car",
        "Robin",
      ],
      [
        "D-006",
        "2026-08-12",
        "Delay optional hardware above EUR 50 for a week",
        "Check if the existing setup can do the job",
        "hobby",
        "Robin",
      ],
    ],
  );
  out.put(
    "events.csv",
    csv([
      ["id", "date", "time", "title", "repeat", "area", "source"],
      ["E-001", "1990-03-14", "", "Sam's birthday", "yearly", "about", "Robin"],
      ["E-002", "2026-12-15", "09:30", "Dentist check-up at Mothglass Dental", "", "home", "Appointment card"],
      ["E-003", "2026-10-06", "19:00", "Board-game night at Tansyspindle", "weekly", "hobby", "Robin"],
      ["E-004", "2025-12-05", "", "Rent clears", "monthly", "home", "Lease"],
      ["E-005", "2027-02-12", "", "Weekend trip to the coast", "", "home", "Robin"],
      ["E-006", "2026-01-10", "09:00", "Electricity bill check", "monthly", "home", "Mothwire bill"],
      ["E-007", "2026-01-13", "", "Home internet bill clears", "monthly", "home", "Flintcoil invoice"],
      ["E-008", "2026-12-13", "17:00", "Weekly review", "weekly", "journal", "Robin"],
      ["E-009", "2026-12-12", "10:00", "Saturday sketch walk", "weekly", "side-projects", "Robin"],
      ["E-010", "1992-10-11", "", "Robin's birthday", "yearly", "about", "Robin"],
      ["E-011", "2026-12-18", "11:30", "Portfolio review practice", "", "career", "Robin"],
      ["E-012", "2026-03-19", "", "Motor cover renewal", "yearly", "car", "Redspindle Mutual"],
      ["E-013", "2026-01-05", "", "Cloud storage bill clears", "monthly", "finance-ledger", "Pencilmere"],
    ]),
  );
}
