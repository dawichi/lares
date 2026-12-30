/**
 * End-to-end upgrade test (LARES-117): sets up a vault with a published release, fills it with that release's demo
 * data, upgrades it to the working tree as an owner would, and checks that nothing the owner had was lost.
 * Network: it runs `bun install --frozen-lockfile`, so it is not part of `bun run test`.
 * Usage: bun run e2e:upgrade [vX.Y.Z ...]   (default: the latest release tag of this checkout)
 *
 * What is checked is general, so a release needs no code here. A failure means the release breaks existing vaults,
 * or its migration guide (migrations/unreleased.md before the release) doesn't say what they will see:
 * - only framework files change, and an owner's edit in one of them survives;
 * - every note, registry row and dataset row reads the same, and so do the budget's figures;
 * - doctor finds no error, and the guide names every warning that is new;
 * - the upgraded vault still imports a statement and commits through its hooks;
 * - both stock modules (media-log, finance-ledger) come through with an owner's edits to their files and rows of
 *   their own: the module descriptors take the release's compatible range, an owner who pinned a module is stopped
 *   before anything is written, and every installed module admits the version the vault now runs (the release's
 *   version, and from 0.6 on also the start of its minor series, never the next minor).
 *
 * The published release is set up and upgraded without `--ui`, so its vault keeps the legacy dashboard behavior.
 * Its owner then opts into `dashboard.ui: none` and resets a dashboard file.
 * A second journey (e2e-upgrade-agents-only.ts) upgrades a `dashboard.ui: none` vault made by the working tree.
 *
 * Isolation (maintainer rule): everything happens under one new temporary directory, deleted at the end, with its
 * own HOME, Git config and Bun cache. Tags are created only in a throwaway clone; nothing is pushed.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_VERSION, compareVersions, parseLock, satisfies } from "../template/.lares/app/core/src/index.ts";
import { agentsOnlyUpgrade, editView, resetView } from "./e2e-upgrade-agents-only.ts";
import {
  moduleFile,
  moduleProblems,
  moduleRange,
  OWNER_NOTE,
  ownerFiles,
  pinnedRange,
  pinRange,
  rangeExpectations,
  STOCK_MODULES,
  withoutOwnerNotes,
} from "./e2e-upgrade-modules.ts";

const REPO = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const APP = "template/.lares/app";
const LEDGER = "areas/finance-ledger/data/transactions.csv";
const OWN_RULE = "- The owner's own rule: file receipts by month.";

const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-e2e-upgrade-")));
const env: Record<string, string> = {
  PATH: [join(root, "traps"), dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(":"),
  TMPDIR: join(root, "tmp"),
  GIT_CONFIG_NOSYSTEM: "1",
  BUN_INSTALL_CACHE_DIR: join(root, "bun-cache"),
};

// The OS credential store, the scheduler and notifications: a call by name is recorded and fails.
const TRAPS = ["security", "secret-tool", "launchctl", "systemctl", "crontab", "osascript"];
const trapped = join(root, "trapped.log");

function sh(cmd: string[], cwd: string): { code: number; out: string } {
  const r = Bun.spawnSync(cmd, { cwd, env });
  return { code: r.exitCode, out: `${r.stdout}${r.stderr}` };
}
function must(cmd: string[], cwd: string): string {
  const r = sh(cmd, cwd);
  if (r.code !== 0) throw new Error(`${cmd.join(" ")} (exit ${r.code}):\n${r.out}`);
  return r.out;
}
const lines = (text: string) => text.split(/[\n\0]/).filter(Boolean);
const newer = (a: string, b: string) => (compareVersions(a.slice(1), b.slice(1)) ?? 0) > 0;

/** What an owner would notice, read by the vault's own core so each side uses its own release. */
interface Reading {
  readonly notes: readonly string[];
  readonly registries: Readonly<Record<string, unknown>>;
  /** Dataset → its rows (field → value) and how many could not be read; `null` rows: the file was refused. */
  readonly datasets: Readonly<Record<string, { rows: Record<string, string>[] | null; invalid: number }>>;
  /** Month → each limit's figures. */
  readonly budget: Readonly<Record<string, unknown>>;
  readonly issues: readonly { severity: string; code: string; path: string; message: string }[];
}
const READER = `
const vault = process.argv[2];
const core = await import(vault + "/.lares/app/core/src/index.ts");
const { BunVaultReader } = await import(vault + "/.lares/app/cli/src/fs-reader.ts");
const s = core.buildSnapshot(await core.readVaultFiles(new BunVaultReader(vault)));
const flat = (l) => [l, ...(l.inside ?? []).flatMap(flat)];
const figures = (month) => {
  const b = core.budget(s, { month });
  return (b.lines ?? b.categories).flatMap(flat).map((l) =>
    [l.id, l.currency, l.limit, l.spent, l.spentWithoutExceptional, l.over, l.average3, l.average6, l.averageAll]);
};
console.log(JSON.stringify({
  notes: s.notes.map((n) => n.path + ":" + n.type),
  registries: Object.fromEntries(s.registries.map((r) => [r.path, r.rows.map((row) => row.cells)])),
  datasets: Object.fromEntries([...s.datasets].map(([name, d]) => [name, {
    rows: d.rows === null ? null : d.rows.map((r) => Object.fromEntries([...r.values].map(([f, v]) => [f, v.key]))),
    invalid: d.invalidRows.length,
  }])),
  budget: Object.fromEntries(core.budget(s, { month: "2026-11" }).availableMonths.map((m) => [m, figures(m)])),
  issues: s.issues.map(({ severity, code, path, message }) => ({ severity, code, path, message })),
}));
`;
const SETUP_DRIVER = `import { parseSetupArgs, setup } from "./cli/src/setup.ts";
const args = parseSetupArgs(Bun.argv.slice(2));
if ("error" in args) throw new Error(args.error);
const result = await setup({ ...args, confirm: async () => true, confirmTyped: async () => false });
console.log(result.out);
process.exit(result.code);
`;
// The old release's own upgrade code, as in the owner's vault. Only the question in the terminal is answered here.
const UPGRADE_DRIVER = `import { evolve, parseEvolution } from "./cli/src/evolution.ts";
const result = await evolve(parseEvolution("upgrade", Bun.argv.slice(2), process.cwd()), { confirm: async () => true });
console.log(result.out);
process.exit(result.code);
`;

/** The working tree, uncommitted work included, as the next release in a throwaway clone. */
function releaseWorkingTree(latest: string): { clone: string; tag: string; guides: (from: string) => string } {
  const clone = join(root, "release");
  must(["git", "clone", "-q", "--no-hardlinks", REPO, clone], root);
  must(["git", "remote", "remove", "origin"], clone);
  must(["git", "checkout", "-q", "--detach"], clone);
  must(["git", "rm", "-rq", "."], clone);
  for (const file of lines(must(["git", "ls-files", "-z", "-co", "--exclude-standard"], REPO))) {
    if (!existsSync(join(REPO, file))) continue;
    mkdirSync(dirname(join(clone, file)), { recursive: true });
    cpSync(join(REPO, file), join(clone, file), { verbatimSymlinks: true });
  }
  // While a release is prepared its version and guide are already there; before that, the notes are in unreleased.md.
  const [major, minor, patch] = latest.slice(1).split(".").map(Number) as [number, number, number];
  const tag = newer(`v${CORE_VERSION}`, latest) ? `v${CORE_VERSION}` : `v${major}.${minor}.${patch + 1}`;
  const guide = join(clone, `migrations/${tag}.md`);
  if (!existsSync(guide)) {
    const notes = join(clone, "migrations/unreleased.md");
    writeFileSync(guide, existsSync(notes) ? readFileSync(notes) : "# Unreleased\n");
  }
  must(["git", "add", "-A"], clone);
  must(["git", "commit", "-q", "--allow-empty", "-m", "The working tree as a release"], clone);
  must(["git", "tag", "-a", "-m", tag, tag], clone);
  const guides = (from: string) =>
    lines(must(["git", "ls-files", "migrations"], clone))
      .map((path) => ({ path, version: /^migrations\/(v\d.*)\.md$/.exec(path)?.[1] }))
      .filter((g) => g.version !== undefined && newer(g.version, from) && !newer(g.version, tag))
      .map((g) => readFileSync(join(clone, g.path), "utf8"))
      .join("\n");
  return { clone, tag, guides };
}

function upgradeFrom(base: string, release: ReturnType<typeof releaseWorkingTree>): void {
  console.log(`\n${base} → working tree (as ${release.tag})`);
  const check = (name: string, ok: boolean, detail: unknown = ""): void => {
    if (!ok) throw new Error(`✗ ${name}\n${typeof detail === "string" ? detail : JSON.stringify(detail, null, 2)}`);
    console.log(`✓ ${name}`);
  };
  const work = join(root, base);
  const home = join(work, "home");
  const old = join(work, "release");
  const vault = join(home, "brain");
  mkdirSync(home, { recursive: true });
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local/share"),
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
  });
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");

  // 1. The published release, set up by its own code.
  must(["git", "clone", "-q", "--no-hardlinks", release.clone, old], work);
  must(["git", "remote", "remove", "origin"], old);
  must(["git", "checkout", "-q", "--detach", base], old);
  const commit = must(["git", "rev-parse", "HEAD"], old).trim();
  must(["bun", "install", "--frozen-lockfile"], join(old, APP));
  writeFileSync(join(old, APP, "e2e-setup-driver.ts"), SETUP_DRIVER);
  writeFileSync(join(old, APP, "e2e-upgrade-driver.ts"), UPGRADE_DRIVER);
  const choices = {
    "--vault": vault,
    "--commit": commit,
    "--source": old,
    "--name": "brain",
    "--timezone": "UTC",
    "--use": "personal",
    "--language": "en",
    "--modules": "media-log,finance-ledger",
    "--agents": "claude-code,codex",
    "--date": "2026-12-07",
    "--backup": "external",
  };
  const setup = sh(["bun", join(old, APP, "e2e-setup-driver.ts"), ...Object.entries(choices).flat()], work);
  check("the published release sets up a vault", setup.code === 0, setup.out);
  const text = (path: string) => readFileSync(join(vault, path), "utf8");
  const installed = () => Object.fromEntries(STOCK_MODULES.map((name) => [name, text(moduleFile(name))]));
  const oldProblems = moduleProblems({ manifest: text(".lares/manifest.yaml"), modules: installed() });
  check(
    "both stock modules are installed from upstream and fit the published release",
    oldProblems.length === 0,
    oldProblems,
  );
  const oldRanges = Object.fromEntries(STOCK_MODULES.map((name) => [name, moduleRange(text(moduleFile(name)))]));

  // 2. That release's demo data, plus an owner's edit in a file the framework also maintains.
  const lockOf = () => {
    const lock = parseLock(readFileSync(join(vault, ".lares/upstream.lock"), "utf8"));
    if (!lock.ok) throw new Error("upstream.lock can't be read");
    return [...lock.lock.files.keys()] as string[];
  };
  const before = lockOf();
  const demo = join(old, "demo-vault");
  const framework = new Set([
    ...before,
    ...lines(readFileSync(join(demo, ".lares/synced-from-template.txt"), "utf8")).map((p) => `.lares/${p}`),
    ".lares/synced-from-template.txt",
    ".lares/manifest.yaml",
    "AGENTS.md",
    "CLAUDE.md",
  ]);
  const data = lines(must(["git", "ls-files", "-z"], demo)).filter((p) => !framework.has(p));
  for (const path of data) {
    mkdirSync(dirname(join(vault, path)), { recursive: true });
    cpSync(join(demo, path), join(vault, path));
  }
  // An owner's edits to each stock module's framework files, and rows of their own in the module's datasets.
  const edited = STOCK_MODULES.map((name) => `areas/${name}/AGENTS.md`);
  for (const path of edited) writeFileSync(join(vault, path), `${text(path).trimEnd()}\n${OWN_RULE}\n`);
  const customized = STOCK_MODULES.flatMap((name) => ownerFiles(name));
  for (const { path, edit } of customized) writeFileSync(join(vault, path), edit(text(path)));
  const append = (path: string, row: string) => writeFileSync(join(vault, path), `${text(path).trimEnd()}\n${row}\n`);
  append("areas/media-log/data/games.csv", "G-900,A game the owner added,switch,backlog,2026-12-01,,,,,Robin");
  // The row has as many fields as the file's header in the published release (0.5.x has no `budget` column yet).
  const categories = "areas/finance-ledger/data/categories.csv";
  const width = text(categories).split("\n", 1)[0]?.split(",").length ?? 0;
  append(categories, ["pets", "Pets", "expense", ...Array<string>(Math.max(0, width - 3)).fill("")].join(","));
  const untracked = [...edited, ...customized.map((c) => c.path)].filter((path) => !before.includes(path));
  check(
    "the owner's edits are all in files the framework maintains (upstream.lock)",
    untracked.length === 0,
    untracked,
  );
  must(["git", "add", "-A"], vault);
  const filled = sh(["git", "commit", "-q", "-m", "A year of notes and data"], vault);
  check(`its demo data commits through the vault's hooks (${data.length} files)`, filled.code === 0, filled.out);
  const reader = join(root, "read.ts");
  writeFileSync(reader, READER);
  const read = () => JSON.parse(must(["bun", reader, vault], join(vault, ".lares/app"))) as Reading;
  const was = read();
  check(
    "the vault starts healthy, with ledger rows and budget figures to compare",
    was.issues.every((i) => i.severity !== "error") &&
      (was.datasets["finance-ledger.transactions"]?.rows?.length ?? 0) > 500 &&
      Object.values(was.budget).flat().length > 0,
    was.issues,
  );
  const ownRows = [
    was.datasets["media-log.games"]?.rows?.some((r) => Object.values(r).includes("G-900")),
    was.datasets["finance-ledger.categories"]?.rows?.some((r) => Object.values(r).includes("pets")),
  ];
  check("the owner's own rows in both modules read before the upgrade", ownRows.every(Boolean), ownRows);
  const start = must(["git", "rev-parse", "HEAD"], vault).trim();

  // 3. The upgrade, run by the old release's code: security-relevant changes need the owner's terminal.
  const upgrade = (...args: string[]) =>
    sh(
      [
        "bun",
        join(old, APP, "e2e-upgrade-driver.ts"),
        ...[...args, "--tag", release.tag, "--source", release.clone, "--vault", vault],
      ],
      old,
    );
  // An owner who pinned a stock module below the new release: the release changes the same line, so the upgrade stops
  // before it writes anything and the vault is exactly as it was. A release that leaves the module's range as the
  // published one has no such line to change (a pin then merges like any owner edit), so the scenario needs a base
  // whose range the release moves.
  const releasedRange = moduleRange(readFileSync(join(release.clone, "modules/finance-ledger/module.yaml"), "utf8"));
  if (releasedRange !== oldRanges["finance-ledger"]) {
    const pinnedPath = moduleFile("finance-ledger");
    const [from, target] = [base.slice(1), release.tag.slice(1)];
    const pin = pinnedRange(from, target);
    check(
      `the owner's pin ${pin} admits ${base} and refuses ${release.tag}`,
      satisfies(from, pin) === true && satisfies(target, pin) === false,
    );
    writeFileSync(join(vault, pinnedPath), pinRange(text(pinnedPath), pin));
    must(["git", "add", "--", pinnedPath], vault);
    const pinned = sh(["git", "commit", "-q", "-m", "Pin a module below the new release"], vault);
    check("an owner can pin a stock module and commit it", pinned.code === 0, pinned.out);
    const stuck = must(["git", "rev-parse", "HEAD"], vault).trim();
    const blocked = upgrade("plan");
    check(
      "a pinned module stops the upgrade at the plan, naming its descriptor",
      blocked.code === 2 &&
        blocked.out.includes("Upgrade stopped before writing any vault files") &&
        blocked.out.includes(`${pinnedPath}:`),
      blocked.out,
    );
    const blockedApply = upgrade("apply", "--terminal");
    check("applying it is refused too", blockedApply.code === 2, blockedApply.out);
    check(
      "the refused upgrade left the pinned vault as it was",
      must(["git", "rev-parse", "HEAD"], vault).trim() === stuck &&
        must(["git", "status", "--porcelain"], vault) === "" &&
        moduleRange(text(pinnedPath)) === pin,
    );
    must(["git", "revert", "--no-edit", "HEAD"], vault);
    check(
      "the owner's edits are back once the pin is reverted",
      moduleRange(text(pinnedPath)) === oldRanges["finance-ledger"],
    );
  } else {
    console.log(`  (the pin rehearsal is skipped: ${base} and the working tree both accept ${releasedRange})`);
  }
  const plan = upgrade("plan");
  check("the upgrade can be planned, with no conflict", plan.code === 0, plan.out);
  const released = Object.fromEntries(
    STOCK_MODULES.map((name) => [name, readFileSync(join(release.clone, "modules", name, "module.yaml"), "utf8")]),
  );
  const widened = STOCK_MODULES.filter((name) => moduleRange(released[name] as string) !== oldRanges[name]);
  check(
    `the plan changes the descriptor of every module whose range the release moved (${widened.length})`,
    widened.every((name) => plan.out.includes(`modify ${moduleFile(name)} `)),
    plan.out,
  );
  const applied = upgrade("apply", "--terminal");
  check("the upgrade applies and commits through the hooks", applied.code === 0, applied.out);

  // 4. Nothing of the owner's changed.
  const allowed = new Set([...before, ...lockOf(), ".lares/manifest.yaml", ".lares/upstream.lock"]);
  const changed = lines(must(["git", "diff", "--name-only", "-z", "--no-renames", start, "HEAD"], vault));
  const foreign = changed.filter((p) => !allowed.has(p) && !/^\.(claude|codex|agents)\//.test(p));
  check(`only framework files changed (${changed.length})`, changed.length > 0 && foreign.length === 0, foreign);
  check(
    "the owner's line in each module's AGENTS.md is kept",
    edited.every((path) => text(path).includes(OWN_RULE)),
  );
  const lostNotes = customized.filter(({ path }) => !text(path).includes(OWNER_NOTE)).map((c) => c.path);
  check(
    `the owner's edits to the modules' own files are kept (${customized.length} files)`,
    lostNotes.length === 0,
    lostNotes,
  );
  const stale = STOCK_MODULES.filter((name) => withoutOwnerNotes(text(moduleFile(name))) !== released[name]);
  check("each module descriptor is the release's, plus the owner's notes", stale.length === 0, stale);
  const problems = moduleProblems({
    manifest: text(".lares/manifest.yaml"),
    modules: installed(),
    expect: rangeExpectations(release.tag.slice(1)),
  });
  check(
    `both modules are listed, compatible with ${release.tag}, and bounded as the series needs`,
    problems.length === 0,
    problems,
  );
  check("the vault is left clean", must(["git", "status", "--porcelain"], vault) === "");
  // A vault from a published release records no dashboard.ui and keeps the legacy full install and UI build.
  const { dashboard } = Bun.YAML.parse(text(".lares/manifest.yaml")) as { dashboard?: { ui?: string } };
  check(
    "the legacy vault gets no dashboard.ui, and its web UI is still built",
    dashboard?.ui === undefined && existsSync(join(vault, ".lares/app/desktop/ui/dist/index.html")),
    dashboard,
  );
  const is = read();
  check(
    "every note and registry row reads the same",
    Bun.deepEquals([was.notes, was.registries], [is.notes, is.registries]),
  );
  // A release may add a dataset. The ones the vault had keep every row and every value.
  const lost = Object.entries(was.datasets).filter(([name, d]) => !Bun.deepEquals(d, is.datasets[name]));
  check(
    `every dataset row reads the same (${Object.keys(was.datasets).length} datasets)`,
    lost.length === 0,
    lost
      .map(([name, d]) => `${name}: ${d.rows?.length} rows before, ${is.datasets[name]?.rows?.length} after`)
      .join("\n"),
  );
  const months = Object.keys(was.budget);
  const moved = months.filter((m) => !Bun.deepEquals(was.budget[m], is.budget[m]));
  check(`every budget figure is the same (${months.length} months)`, moved.length === 0, moved);

  // 5. What doctor says is nothing worse than what the guide announces.
  const id = (i: Reading["issues"][number]) => `${i.severity} ${i.code} ${i.path}: ${i.message}`;
  const known = new Set(was.issues.map(id));
  const fresh = is.issues.filter((i) => !known.has(id(i)));
  check("no errors after the upgrade", !fresh.some((i) => i.severity === "error"), fresh.map(id));
  const moduleIssues = is.issues.filter(
    (i) => i.code.startsWith("framework.module") || i.code === "schema.unknown-module",
  );
  check("doctor sees no module problem at all", moduleIssues.length === 0, moduleIssues.map(id));
  const guide = release.guides(base);
  const untold = fresh.filter((i) => !guide.includes(`\`${i.code}\``) || !guide.includes(i.path));
  check(
    `the migration guide names every new warning and its file (${fresh.length})`,
    untold.length === 0,
    untold.map(id),
  );
  const lares = join(vault, ".lares/bin/lares");
  const doctor = sh([lares, "doctor", "--only", "safety"], vault);
  check("doctor's safety checks pass", doctor.code === 0, doctor.out);
  const contract = sh([lares, "doctor", "--only", "contract"], vault);
  check("doctor's contract checks pass, modules included", contract.code === 0, contract.out);

  // 6. The upgraded vault works with the files it had.
  const statement = "sources/demo-bank/after-upgrade.csv";
  writeFileSync(
    join(vault, statement),
    "Demo Bank\nEveryday account\nDate;Description;Amount;Balance\n09/12/2026;After the upgrade;-12,50;0\n",
  );
  const imported = sh([lares, "import", "demo-bank", statement, "--write"], vault);
  check("a statement still imports", imported.code === 0 && imported.out.includes("Appended 1 rows"), imported.out);
  const again = sh([lares, "import", "demo-bank", statement], vault);
  check("importing it again finds the duplicate", again.out.includes("0 new rows, 1 duplicates skipped"), again.out);
  must(["git", "add", "--", statement, LEDGER], vault);
  const committed = sh(["git", "commit", "-q", "-m", "Import a statement"], vault);
  check("the import commits through the upgraded hooks", committed.code === 0, committed.out);

  // 7. The legacy owner opts out of the dashboard in a reviewed change, then resets a dashboard file.
  const upgraded = must(["git", "rev-parse", "HEAD"], vault).trim();
  const manifestText = text(".lares/manifest.yaml");
  const opted = /^dashboard:$/m.test(manifestText)
    ? manifestText.replace(/^dashboard:$/m, "dashboard:\n  ui: none")
    : `${manifestText.trimEnd()}\ndashboard:\n  ui: none\n`;
  writeFileSync(join(vault, ".lares/manifest.yaml"), opted);
  must(["git", "add", "--", ".lares/manifest.yaml"], vault);
  const chosen = sh(["git", "commit", "-q", "-m", "No dashboard"], vault);
  check("the legacy owner can commit dashboard.ui: none", chosen.code === 0, chosen.out);
  const page = join(vault, ".lares/app/desktop/ui/dist/index.html");
  const builtAt = statSync(page).mtimeMs;
  editView(vault, (args) => void must(["git", ...args], vault));
  resetView({ vault, source: release.clone, run: sh, check });
  check("the reset built no UI: the old page is as it was", statSync(page).mtimeMs === builtAt);
  const refused = sh([lares, "serve"], vault);
  check("`lares serve` is refused", refused.code === 2 && refused.out.includes("dashboard.ui is none"), "");
  check(
    "the owner's lines and history are kept",
    sh(["git", "merge-base", "--is-ancestor", upgraded, "HEAD"], vault).code === 0 &&
      edited.every((path) => text(path).includes(OWN_RULE)) &&
      customized.every(({ path }) => text(path).includes(OWNER_NOTE)) &&
      must(["git", "status", "--porcelain"], vault) === "",
  );
}

try {
  for (const dir of ["traps", "tmp"]) mkdirSync(join(root, dir));
  for (const name of TRAPS) {
    writeFileSync(join(root, "traps", name), `#!/bin/sh\necho "${name} $*" >> "${trapped}"\nexit 97\n`, {
      mode: 0o755,
    });
  }
  const releases = lines(must(["git", "tag", "--list", "v*"], REPO))
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => (newer(a, b) ? 1 : -1));
  const latest = releases.at(-1);
  if (latest === undefined) throw new Error("No release tags in this checkout: run git fetch --tags first.");
  const bases = Bun.argv.length > 2 ? Bun.argv.slice(2) : [latest];
  const unknown = bases.filter((b) => !releases.includes(b));
  if (unknown.length > 0) throw new Error(`Not a release tag of this checkout: ${unknown.join(", ")}`);
  writeFileSync(join(root, "gitconfig"), "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");
  env["GIT_CONFIG_GLOBAL"] = join(root, "gitconfig");
  const release = releaseWorkingTree(latest);
  for (const base of bases) upgradeFrom(base, release);
  if (existsSync(trapped))
    throw new Error(`✗ the credential store or the scheduler was called:\n${readFileSync(trapped, "utf8")}`);
  await agentsOnlyUpgrade({ root, release: release.clone, tag: release.tag });
  console.log(`\nE2E upgrade: ${bases.join(", ")} → working tree passed, as did the agents-only upgrade.`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
