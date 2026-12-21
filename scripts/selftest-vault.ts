/**
 * A throwaway Git copy of the demo vault for the self-tests (LARES-043), so the Changes view has history:
 * a first commit by the user and an agent turn that changes an area page and a `sources/` file (which the
 * default allow-list hides). Fixed author and dates; no system or global Git config. Returns the folder and
 * a cleanup function.
 */
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fillTemplate, isInstalledOrBuilt, useTemplateVars } from "../template/.lares/app/core/src/index.ts";

/**
 * Replaces `from` by `to` exactly once in a file of the temporary copy, and fails loudly when the demo vault no
 * longer holds `from`, so the fixture below can never silently stop applying.
 */
function edit(dir: string, file: string, from: string, to: string): void {
  const path = join(dir, file);
  const text = readFileSync(path, "utf8");
  if (text.split(from).length !== 2) throw new Error(`${file}: expected exactly one "${from.trim()}"`);
  writeFileSync(
    path,
    text.replace(from, () => to),
  );
}

/**
 * The sidebar the self-test checks (spec/sidebar.md): Side projects promoted with its tabs under it, a group "Money"
 * (open) holding the Career and Finance areas in that order, a group "Household" (open) holding the Home area and a
 * route pin to Car's Costs tab, then the Areas list with every area not placed above. Both groups have a page of
 * their own (v0.5.1, `#/groups/money`, `#/groups/household`). The areas keep the v0.4.7 order (`area_order`), so the
 * Areas list is the area cards' order without the four areas placed above.
 */
const SIDEBAR_CONFIG = [
  "  sidebar:",
  "    workspace:",
  "      - { area: side-projects, expand: true }",
  "      - group: Money",
  "        icon: wallet",
  "        expand: true",
  "        items:",
  "          - { area: career }",
  "          - { area: finance-ledger }",
  "      - group: Household",
  "        icon: house",
  "        expand: true",
  "        items:",
  "          - { area: home }",
  "          - { label: Car costs, route: areas/car/costs }",
  "      - { areas: remaining }",
  "",
].join("\n");

/** Two more charts for the Hobby page, so a composed page places two charts side by side and one on its own row. */
const HOBBY_MONTH_VIEW = [
  "title: Hobby spend by month",
  "placement:",
  "  area: hobby",
  "source:",
  "  dataset: hobby-purchases",
  "chart:",
  "  mark: bar",
  "  encoding:",
  '    x: { field: date, timeUnit: yearmonth, type: ordinal, title: null, axis: { format: "%b" } }',
  "    y: { aggregate: sum, field: amount_eur, type: quantitative, title: Net cost (EUR) }",
  "    color: { value: primary }",
  "",
].join("\n");

const HOBBY_COUNT_VIEW = [
  "title: Hobby purchases by count",
  "placement:",
  "  area: hobby",
  "source:",
  "  dataset: hobby-purchases",
  "chart:",
  "  mark: bar",
  "  encoding:",
  '    y: { field: kind, type: nominal, sort: "-x", title: null }',
  "    x: { aggregate: count, field: id, type: quantitative, title: Purchases }",
  "",
].join("\n");

/** The sections of the long text of the Hobby page: each one is a heading, a paragraph and a sub-heading with text. */
const HOBBY_SECTIONS = [
  "Games",
  "Hardware",
  "Returns",
  "Wish list",
  "Storage",
  "Accessories",
  "Seasonal sales",
  "Subscriptions",
  "Second hand",
  "Gifts",
];

/**
 * An approved Overview page for Hobby (spec/views.md "Area pages"): text, a block with both charts, more text
 * long enough that the page needs scrolling, and a block of one chart in one column. Fictional, impersonal text.
 */
function hobbyPage(): string {
  const filler =
    "This paragraph stands in for a longer note about how the purchases in this section are planned, compared and " +
    "recorded. It is deliberately wordy so that the page is taller than a window and needs scrolling to reach its " +
    "last section. A paragraph like this is only here to take up room on the page.";
  const sections = HOBBY_SECTIONS.map(
    (name) =>
      `## ${name} notes\n\n${filler}\n\n${filler}\n\n### ${name} checklist\n\n- Compare the prices of two shops.\n- Keep the receipt with the purchase.\n\n${filler}\n`,
  );
  return [
    "# Hobby purchases",
    "",
    "## Spending at a glance",
    "",
    "Where the money went, by kind and by month.",
    "",
    "| Record | Document |",
    "| --- | --- |",
    "| [Purchase log](../data/purchases.csv) | [Receipt](../receipts/sample.pdf) |",
    "| Missing | [Old receipt](../receipts/missing.pdf) |",
    "| Unsupported | [Drawing](../receipts/drawing.svg) |",
    "| Text | [Caption](../receipts/caption.txt) |",
    "",
    "```lares-view",
    "hobby-spend-by-kind",
    "hobby-spend-by-month",
    "```",
    "",
    ...sections.slice(0, 5),
    "## Purchases by count",
    "",
    "A single chart in one column.",
    "",
    "```lares-view 1",
    "hobby-purchases-by-count",
    "```",
    "",
    ...sections.slice(5),
  ].join("\n");
}

/**
 * The personalization the self-test checks on the temporary copy only (never the demo vault or a fresh one):
 * - v0.4.7: areas listed Career then Car (the demo's default order is alphabetical), Career with an icon and a
 *   colour, Car without either, and the Car Costs tab listing the month chart first (its default order is by file
 *   name, so "by kind" would come first);
 * - v0.5.0: a customized sidebar (`dashboard.sidebar`) and an approved, composed Overview page for Hobby, with long
 *   text, two charts side by side and a chart on its own;
 * - v0.5.1: the sidebar's two groups, each with its own page.
 */
function personalize(dir: string): void {
  appendFileSync(join(dir, ".lares/manifest.yaml"), `dashboard:\n  area_order: [career, car]\n${SIDEBAR_CONFIG}`);
  const careerTabs = "tabs: [Overview, Pipeline, Timeline, Companies]\n";
  edit(dir, "areas/career/status.md", careerTabs, `${careerTabs}icon: briefcase\ncolor: blue\n`);
  const carTabs = "tabs: [Overview, Costs, Table]\n";
  edit(dir, "areas/car/status.md", carTabs, `${carTabs}view_order:\n  Costs: [car-costs-by-month]\n`);
  const hobbySummary = "summary: Nine purchases and returns recorded, including five games.\n";
  edit(dir, "areas/hobby/status.md", hobbySummary, `${hobbySummary}icon: house\npages:\n  Overview: overview.md\n`);
  writeFileSync(join(dir, ".lares/views/hobby-spend-by-month.view.yaml"), HOBBY_MONTH_VIEW);
  writeFileSync(join(dir, ".lares/views/hobby-purchases-by-count.view.yaml"), HOBBY_COUNT_VIEW);
  mkdirSync(join(dir, "areas/hobby/pages"), { recursive: true });
  writeFileSync(join(dir, "areas/hobby/pages/overview.md"), hobbyPage());
  // Only the signature is needed. The self-test runs the Rust checks without launching a viewer.
  const receipts = join(dir, "areas/hobby/receipts");
  mkdirSync(receipts, { recursive: true });
  writeFileSync(join(receipts, "sample.pdf"), "%PDF-1.4\n% Fictional receipt\n%%EOF\n");
  writeFileSync(join(receipts, "caption.txt"), "Fictional caption");
  writeFileSync(join(receipts, "drawing.svg"), "<svg/>");
  writeFileSync(join(receipts, "invalid.pdf"), "MZ - wrong signature");
  writeFileSync(join(receipts, "scan.png"), Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  writeFileSync(join(receipts, "scan.jpeg"), Buffer.from("ffd8ffe000104a464946000101000000", "hex"));
  writeFileSync(join(receipts, "scan.webp"), Buffer.from("524946461a0000005745425056503820", "hex"));
  appendFileSync(join(dir, "areas/hobby/status.md"), "\n[Purchase scan](receipts/scan.png)\n");
  appendFileSync(
    join(dir, "areas/side-projects/inkweather.md"),
    "\n[Sample photo](../hobby/receipts/scan.jpeg) and [Sample image](../hobby/receipts/scan.webp).\n",
  );
}

const DEMO = realpathSync(fileURLToPath(new URL("../demo-vault", import.meta.url)));
const REPO = realpathSync(fileURLToPath(new URL("..", import.meta.url)));

export function selfTestVault({ personalized = true }: { personalized?: boolean } = {}): {
  dir: string;
  cleanup: () => void;
} {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-vault-"))), "vault");
  const cleanup = () => rmSync(join(dir, ".."), { recursive: true, force: true });
  try {
    cpSync(DEMO, dir, { recursive: true });
    if (personalized) personalize(dir);
    const git = (date: string, ...args: string[]) => {
      const result = Bun.spawnSync(["git", ...args], {
        cwd: dir,
        env: {
          PATH: process.env["PATH"] ?? "",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_AUTHOR_NAME: "Robin Vale",
          GIT_AUTHOR_EMAIL: "robin@example.invalid",
          GIT_COMMITTER_NAME: "Robin Vale",
          GIT_COMMITTER_EMAIL: "robin@example.invalid",
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
      });
      if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    };
    git("2026-12-01T09:00:00+00:00", "init", "-q", "-b", "main");
    git("2026-12-01T09:00:00+00:00", "add", "-A");
    git("2026-12-01T09:00:00+00:00", "commit", "-q", "-m", "Set up the demo vault");
    appendFileSync(join(dir, "areas/home/status.md"), "\nThe boiler service is booked.\n");
    mkdirSync(join(dir, "sources/demo-bank"), { recursive: true });
    writeFileSync(join(dir, "sources/demo-bank/statement.csv"), "date,amount\n2026-12-01,-42.00\n");
    git("2026-12-02T18:30:00+00:00", "add", "-A");
    git(
      "2026-12-02T18:30:00+00:00",
      "commit",
      "-q",
      "-m",
      "lares: update 2 files (areas/home, sources)",
      "-m",
      "Lares-Agent: claude-code",
    );
    return { dir, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * A vault as a fresh /setup leaves it (LARES-067): the template's framework and starting files, no modules,
 * no data, one commit. Built from the tracked template files without installing anything, because the
 * dashboard only reads the vault. Returns the folder and a cleanup function.
 */
export function freshTestVault(): { dir: string; cleanup: () => void } {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-fresh-"))), "vault");
  const cleanup = () => rmSync(join(dir, ".."), { recursive: true, force: true });
  try {
    const listed = Bun.spawnSync(["git", "ls-files", "-z", "--", "template/.lares", "template/vault"], { cwd: REPO });
    const vars = {
      "vault-name": "fresh",
      "install-date": "2026-12-01",
      areas: "| (none yet) | |",
      ...useTemplateVars("personal", "en"),
    };
    for (const file of listed.stdout.toString().split("\0").filter(Boolean)) {
      const vaultPath = file.startsWith("template/vault/")
        ? file.slice("template/vault/".length)
        : file.slice("template/".length);
      if (vaultPath.startsWith(".lares/") && isInstalledOrBuilt(vaultPath)) continue;
      const target = join(dir, vaultPath);
      mkdirSync(dirname(target), { recursive: true });
      const text = readFileSync(join(REPO, file));
      writeFileSync(target, file.startsWith("template/vault/") ? fillTemplate(text.toString("utf8"), vars) : text);
    }
    writeFileSync(
      join(dir, ".lares/manifest.yaml"),
      "lares: 0.0.0\nbun: 1.4.4\nvault:\n  name: fresh\n  timezone: UTC\n  use: personal\n  language: en\nmodules: []\n",
    );
    const env = {
      PATH: process.env["PATH"] ?? "",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Robin Vale",
      GIT_AUTHOR_EMAIL: "robin@example.invalid",
      GIT_COMMITTER_NAME: "Robin Vale",
      GIT_COMMITTER_EMAIL: "robin@example.invalid",
      GIT_AUTHOR_DATE: "2026-12-01T09:00:00+00:00",
      GIT_COMMITTER_DATE: "2026-12-01T09:00:00+00:00",
    };
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["add", "-A"],
      ["commit", "-q", "-m", "lares: new vault from v0.0.0"],
    ]) {
      const result = Bun.spawnSync(["git", ...args], { cwd: dir, env });
      if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    }
    return { dir, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
