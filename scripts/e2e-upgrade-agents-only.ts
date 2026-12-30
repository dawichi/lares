/**
 * The agents-only upgrade of `bun run e2e:upgrade` (ADR 0026): the working tree sets up a `--ui none` vault and
 * upgrades it to a following release that exists only as a tag in a throwaway clone. No published release before
 * the working tree has `--ui`, so this is separate from the upgrades from published releases.
 *
 * On that vault it also rehearses an upgrade that rolls back, a reset without UI packages, the test commands of the
 * installed upgrade skill, and a switch to `web` (full install, `serve --build`, loopback requests) and back.
 *
 * Everything lives under `<root>/agents-only`, with its own HOME and an empty Bun download cache. Rust, Restic, the
 * OS credential store and the scheduler are replaced on PATH by traps that record the call and fail.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dashboardPackages, storedPackages } from "./e2e-setup-agents-only.ts";

const APP = "template/.lares/app";
const ADAPTER_DOC = ".lares/adapters/claude-code/README.md";
const OWNER_EDIT = "The owner's own adapter note.";
const TRAPS = [
  "cargo",
  "rustc",
  "rustup",
  "restic",
  "security",
  "secret-tool",
  "launchctl",
  "systemctl",
  "crontab",
  "osascript",
];
const OWNER_RULE = "- The owner's own rule: answer in short sentences.";
const OWNER_FACT = "Prefers quokka-themed reminders.";
const RELEASE_LINE = "<!-- A line the next release adds. -->";
const VIEW = ".lares/app/desktop/ui/src/views/Areas.tsx";
const VIEW_EDIT = "// The owner's own view tweak.";
const UPGRADE_SKILL = ".lares/skills/upgrade/SKILL.md";
const TEST_TIMEOUT_MS = 10 * 60_000;
const SERVE_TIMEOUT_MS = 2 * 60_000;

// The shipped upgrade code. Only the question in the terminal is answered here.
const DRIVER = `import { evolve, parseEvolution } from "./cli/src/evolution.ts";
const result = await evolve(parseEvolution("upgrade", Bun.argv.slice(2), process.cwd()), { confirm: async () => true });
console.log(result.out);
process.exit(result.code);
`;

/** Folders a UI or native build writes, anywhere in the app (installed packages aside). */
function buildOutput(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (!e.isDirectory() || e.name === "node_modules") return [];
    const path = join(dir, e.name);
    return e.name === "dist" || e.name === "target" ? [path] : buildOutput(path);
  });
}

/**
 * The test folders of the two commands the vault's upgrade skill tells an agent to run in `.lares/app`. The skill is
 * only compared with these: nothing read from it is executed.
 */
const CORE_TESTS = ["./cli/test", "./core/test"];
const UI_TESTS = ["./desktop/ui/test"];

function assertSkillCommands(skill: string): void {
  const found = skill.split("\n").filter((line) => line.startsWith("cd .lares/app && bun test "));
  const wanted = [CORE_TESTS, UI_TESTS].map((dirs) => `cd .lares/app && bun test ${dirs.join(" ")}`);
  if (found.join("\n") !== wanted.join("\n"))
    throw new Error(`${UPGRADE_SKILL} no longer has the expected test commands:\n${wanted.join("\n")}`);
}

/** Records the owner's edit of a dashboard source file, so that a reset has something to restore. */
export function editView(vault: string, git: (args: string[]) => void): void {
  writeFileSync(join(vault, VIEW), `${readFileSync(join(vault, VIEW), "utf8")}${VIEW_EDIT}\n`);
  const custom = join(vault, ".lares/app/CUSTOM.md");
  const notes = existsSync(custom) ? readFileSync(custom, "utf8").trimEnd() : "# Customizations\n";
  writeFileSync(custom, `${notes}\n- \`${VIEW}\`: a view tweak.\n`);
  git(["add", "--", VIEW, ".lares/app/CUSTOM.md"]);
  git(["commit", "-q", "-m", "Tweak a dashboard view"]);
}

/** `lares reset-app` of that edit, as the reset-app skill runs an ordinary plan: nothing is built in mode none. */
export function resetView(o: {
  readonly vault: string;
  readonly source: string;
  readonly run: (cmd: string[], cwd: string) => { code: number; out: string };
  readonly check: (name: string, ok: boolean, detail?: string) => void;
}): void {
  const lares = join(o.vault, ".lares/bin/lares");
  const args = ["--path", VIEW, "--source", o.source, "--vault", o.vault];
  const plan = o.run([lares, "reset-app", "plan", ...args], o.vault);
  const digest = /ordinary:([a-f0-9]{64})/.exec(plan.out)?.[1] ?? /[a-f0-9]{64}/.exec(plan.out)?.[0] ?? "";
  o.check(
    "reset-app plans the view's restoration in mode none",
    plan.code === 0 && digest !== "" && plan.out.includes("Dashboard mode none"),
    plan.out,
  );
  const reset = o.run([lares, "reset-app", "apply", ...args, "--approve", `ordinary:${digest}`], o.vault);
  o.check(
    "reset-app restores it with the reviewed approval",
    reset.code === 0 && !readFileSync(join(o.vault, VIEW), "utf8").includes(VIEW_EDIT),
    reset.out,
  );
}

/**
 * Runs `lares serve --build` until it prints its address, asks it for the page and for a note, and stops it. The
 * address holds the run's token, so no output of the server is ever printed or put in an error.
 */
async function serveOnce(o: {
  readonly lares: string;
  readonly vault: string;
  readonly env: Record<string, string>;
}): Promise<{ page: number; refused: number; read: number; note: string; code: number }> {
  const server = Bun.spawn([o.lares, "serve", "--build"], {
    cwd: o.vault,
    env: o.env,
    stdout: "pipe",
    stderr: "ignore",
  });
  const timer = setTimeout(() => server.kill("SIGKILL"), SERVE_TIMEOUT_MS);
  try {
    let out = "";
    let address: RegExpExecArray | null = null;
    const reader = server.stdout.getReader();
    while (address === null) {
      const { value, done } = await reader.read();
      if (done) throw new Error("`lares serve --build` stopped before printing its address (output withheld)");
      out += new TextDecoder().decode(value);
      address = /(http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})/.exec(out);
    }
    reader.releaseLock();
    const [, origin, token] = address as unknown as [string, string, string];
    const get = (path: string, headers: Record<string, string> = {}) =>
      fetch(`${origin}${path}`, { headers, signal: AbortSignal.timeout(10_000) });
    const page = await get("/");
    const refused = await get("/api/read?path=about%2Fprofile.md");
    const read = await get("/api/read?path=about%2Fprofile.md", { "x-lares-token": token });
    const note = await read.text();
    server.kill("SIGINT");
    return { page: page.status, refused: refused.status, read: read.status, note, code: await server.exited };
  } finally {
    clearTimeout(timer);
    server.kill("SIGKILL");
  }
}

export async function agentsOnlyUpgrade(o: {
  readonly root: string;
  readonly release: string;
  readonly tag: string;
}): Promise<void> {
  const [major, minor, patch] = o.tag.slice(1).split(".").map(Number) as [number, number, number];
  const nextTag = `v${major}.${minor}.${patch + 1}`;
  console.log(`\nagents only: ${o.tag} (working tree) → ${nextTag} (throwaway tag)`);
  const check = (name: string, ok: boolean, detail = ""): void => {
    if (!ok) throw new Error(`✗ agents only: ${name}\n${detail}`);
    console.log(`✓ agents only: ${name}`);
  };
  const base = join(o.root, "agents-only");
  const home = join(base, "home");
  const vault = join(home, "brain");
  const cache = join(base, "bun-cache");
  const checkout = join(base, "release");
  const next = join(base, "next-release");
  const traps = join(base, "traps");
  const trapped = join(base, "trapped.log");
  const cargoTarget = join(base, "cargo-target");
  for (const dir of [home, cache, traps, join(base, "tmp")]) mkdirSync(dir, { recursive: true });
  for (const name of TRAPS) {
    writeFileSync(join(traps, name), `#!/bin/sh\necho "${name} $*" >> "${trapped}"\nexit 97\n`);
    chmodSync(join(traps, name), 0o755);
  }
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    TMPDIR: join(base, "tmp"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local/share"),
    BUN_INSTALL_CACHE_DIR: cache,
    CARGO_HOME: join(base, "cargo-home"),
    CARGO_TARGET_DIR: cargoTarget,
    LARES_DEV_DIR: join(base, "dev"),
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    PATH: [traps, join(home, ".local/bin"), dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  };
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");
  const run = (cmd: string[], cwd: string) => {
    const r = Bun.spawnSync(cmd, { cwd, env });
    return { code: r.exitCode, out: `${r.stdout}${r.stderr}` };
  };
  const must = (cmd: string[], cwd: string): string => {
    const r = run(cmd, cwd);
    if (r.code !== 0) throw new Error(`${cmd.join(" ")} (exit ${r.code}):\n${r.out}`);
    return r.out;
  };
  const clone = (from: string, to: string) => {
    must(["git", "clone", "-q", "--no-hardlinks", from, to], base);
    must(["git", "remote", "remove", "origin"], to);
  };
  const text = (path: string) => readFileSync(join(vault, path), "utf8");

  // 1. The working tree's own setup, as setup/SETUP.md tells an agent to do it.
  clone(o.release, checkout);
  must(["git", "checkout", "-q", "--detach", o.tag], checkout);
  const releaseApp = join(checkout, APP);
  must(["bun", "install", "--frozen-lockfile", "--filter", "@lares/cli", "--filter", "@lares/core"], releaseApp);
  const setup = [
    "bun",
    join(releaseApp, "cli/src/main.ts"),
    "setup",
    ...["--source", checkout, "--tag", o.tag, "--commit", must(["git", "rev-parse", "HEAD"], checkout).trim()],
    ...["--vault", vault, "--name", "brain", "--timezone", "UTC", "--backup", "external"],
    ...["--agents", "claude-code,codex", "--ui", "none", "--date", "2026-12-07"],
  ];
  const preview = run([...setup, "--plan"], base);
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(preview.out)?.[1] ?? "";
  const installed = run([...setup, "--approve", `setup:${digest}`], base);
  check("`lares setup --ui none` succeeds", installed.code === 0, installed.out);
  const app = join(vault, ".lares/app");
  const wanted = storedPackages(releaseApp);
  const frontend = dashboardPackages(releaseApp);

  // 2. The owner's customization: a line in a framework file, and in two files that are theirs.
  writeFileSync(join(vault, "AGENTS.md"), `${text("AGENTS.md").trimEnd()}\n\n${OWNER_RULE}\n`);
  writeFileSync(join(vault, ADAPTER_DOC), `${text(ADAPTER_DOC).trimEnd()}\n\n${OWNER_EDIT}\n`);
  // An edit to a framework file is declared, as the safety check asks.
  writeFileSync(join(vault, ".lares/app/CUSTOM.md"), `# Customizations\n\n- \`${ADAPTER_DOC}\`: a local note.\n`);
  writeFileSync(join(vault, "about/profile.md"), `${text("about/profile.md").trimEnd()}\n\n${OWNER_FACT}\n`);
  must(["git", "add", "--", "AGENTS.md", ADAPTER_DOC, ".lares/app/CUSTOM.md", "about/profile.md"], vault);
  must(["git", "commit", "-q", "-m", "Customize the vault"], vault);
  const start = must(["git", "rev-parse", "HEAD"], vault).trim();

  // 3. A following release that changes that framework file and the CLI, tagged in a throwaway clone only.
  clone(o.release, next);
  const edit = (path: string, change: (s: string) => string) =>
    writeFileSync(join(next, path), change(readFileSync(join(next, path), "utf8")));
  edit(`template/${ADAPTER_DOC}`, (s) => s.replace("\n", `\n\n${RELEASE_LINE}\n`));
  edit(`${APP}/cli/src/main.ts`, (s) => `${s.trimEnd()}\n// A line the next release adds.\n`);
  writeFileSync(join(next, `migrations/${nextTag}.md`), "# Test release\n\nVerify with lares doctor.\n");
  must(["git", "add", "-A"], next);
  must(["git", "commit", "-q", "-m", "The next release"], next);
  must(["git", "tag", "-a", "-m", nextTag, nextTag], next);

  const lares = join(vault, ".lares/bin/lares");
  const target = ["--tag", nextTag, "--source", next, "--vault", vault];
  const plan = run([lares, "upgrade", "plan", ...target], vault);
  check(
    "the installed CLI plans the upgrade in mode none",
    plan.code === 0 && plan.out.includes("Dashboard mode none") && !plan.out.includes("Also refresh"),
    plan.out,
  );
  writeFileSync(join(releaseApp, "e2e-upgrade-driver.ts"), DRIVER);
  // A commit that Git refuses after the files are written: the upgrade must put everything back.
  must(["git", "config", "user.name", ""], vault);
  const failed = run(["bun", join(releaseApp, "e2e-upgrade-driver.ts"), "apply", ...target, "--terminal"], releaseApp);
  must(["git", "config", "--unset", "user.name"], vault);
  check(
    "an upgrade whose commit fails is rolled back, with no UI packages",
    failed.code === 2 &&
      failed.out.includes("the commit was interrupted") &&
      must(["git", "rev-parse", "HEAD"], vault).trim() === start &&
      must(["git", "status", "--porcelain"], vault).trim() === "" &&
      !text(ADAPTER_DOC).includes(RELEASE_LINE) &&
      text(ADAPTER_DOC).includes(OWNER_EDIT) &&
      !existsSync(join(vault, ".git/lares-evolution")) &&
      storedPackages(app).join() === wanted.join(),
    failed.out,
  );
  const applied = run(["bun", join(releaseApp, "e2e-upgrade-driver.ts"), "apply", ...target, "--terminal"], releaseApp);
  check(
    "the upgrade applies, with no desktop build and no UI packages",
    applied.code === 0 && applied.out.includes("no desktop build was made and no UI packages were installed"),
    applied.out,
  );

  // 4. The result.
  check("the upgrade is committed", must(["git", "rev-parse", "HEAD"], vault).trim() !== start);
  check("the vault is left clean", must(["git", "status", "--porcelain"], vault).trim() === "");
  check("the release's framework file change arrived", text(ADAPTER_DOC).includes(RELEASE_LINE), plan.out);
  check("the release's CLI change arrived", text(".lares/app/cli/src/main.ts").includes("next release adds"), plan.out);
  check(
    "the owner's edits are kept, in the framework file and in their own",
    text(ADAPTER_DOC).includes(OWNER_EDIT) &&
      text(".lares/app/CUSTOM.md").includes(ADAPTER_DOC) &&
      text("AGENTS.md").includes(OWNER_RULE) &&
      text("about/profile.md").includes(OWNER_FACT),
  );
  const manifest = Bun.YAML.parse(text(".lares/manifest.yaml")) as { dashboard?: { ui?: string } };
  check("manifest.yaml still records dashboard.ui: none", manifest.dashboard?.ui === "none");
  check(
    `only CLI and core packages are installed (${wanted.join(", ")})`,
    storedPackages(app).join() === wanted.join() && !existsSync(join(app, "desktop/ui/node_modules")),
    storedPackages(app).join(),
  );
  const cached = readdirSync(cache, { recursive: true, encoding: "utf8" });
  const downloaded = frontend.filter((n) => cached.some((entry) => entry === n || entry.startsWith(`${n}@`)));
  check(
    `none of the ${frontend.length} dashboard packages was downloaded`,
    frontend.length > 5 && downloaded.length === 0,
    downloaded.join(),
  );
  check("no UI or native build output", buildOutput(app).length === 0 && !existsSync(cargoTarget));
  const doctor = run([lares, "doctor"], vault);
  check("`lares doctor` passes", doctor.code === 0, doctor.out);
  const found = run([lares, "context", "quokka", "--json"], vault);
  check("`lares context` works", found.code === 0 && found.out.includes('"about/profile.md"'), found.out);
  const untouched = () =>
    check(
      "Rust, Restic, the credential store and the scheduler were never called",
      !existsSync(trapped),
      existsSync(trapped) ? readFileSync(trapped, "utf8") : "",
    );
  untouched();

  // 5. A reset and the skill's CLI/core tests, both with no UI packages.
  const git = (args: string[]) => void must(["git", ...args], vault);
  editView(vault, git);
  resetView({ vault, source: next, run, check: (name, ok, detail) => check(name, ok, detail) });
  check(
    "the reset installs no UI packages and builds nothing",
    storedPackages(app).join() === wanted.join() && buildOutput(app).length === 0,
    storedPackages(app).join(),
  );
  assertSkillCommands(text(UPGRADE_SKILL));
  const test = (dirs: readonly string[]) => {
    const started = performance.now();
    const r = Bun.spawnSync(["bun", "test", ...dirs], { cwd: app, env, timeout: TEST_TIMEOUT_MS });
    const out = `${r.stdout}${r.stderr}`;
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    return { ok: r.exitCode === 0, out: out.slice(-6000), seconds };
  };
  const core = test(CORE_TESTS);
  check(
    `the upgrade skill's CLI and core test command passes in the headless vault (${core.seconds} s)`,
    core.ok,
    core.out,
  );
  check("the tests leave the vault clean", must(["git", "status", "--porcelain"], vault).trim() === "");

  // 6. The owner asks for the browser dashboard: the steps of the migration guide.
  const setMode = (from: string, to: string) => {
    const manifestText = text(".lares/manifest.yaml");
    check(`manifest.yaml has ui: ${from} to change`, manifestText.includes(`ui: ${from}`), manifestText);
    writeFileSync(join(vault, ".lares/manifest.yaml"), manifestText.replace(`ui: ${from}`, `ui: ${to}`));
    git(["add", "--", ".lares/manifest.yaml"]);
    git(["commit", "-q", "-m", `Set the dashboard to ${to}`]);
  };
  setMode("none", "web");
  must(["bun", "install", "--frozen-lockfile"], app);
  check(
    "a full install adds the UI packages",
    frontend.every((n) => storedPackages(app).includes(n)),
    storedPackages(app).join(),
  );
  const served = await serveOnce({ lares, vault, env });
  check(
    "`lares serve --build` serves the page and the owner's note on loopback, and only with its token",
    served.page === 200 && served.refused === 401 && served.read === 200 && served.note.includes(OWNER_FACT),
    `page ${served.page}, without token ${served.refused}, with token ${served.read}`,
  );
  check("the server stops cleanly", served.code === 0, `exit ${served.code}`);
  const ui = test(UI_TESTS);
  check(`the upgrade skill's UI test command passes after the full install (${ui.seconds} s)`, ui.ok, ui.out);

  // 7. And back to no dashboard: the page built a moment ago is not served.
  setMode("web", "none");
  const stopped = run([lares, "serve"], vault);
  check(
    "`lares serve` is refused again in mode none",
    stopped.code === 2 && stopped.out.includes("dashboard.ui is none"),
    stopped.code === 2 ? stopped.out : `exit ${stopped.code} (output withheld)`,
  );
  check(
    "the owner's edits and history are kept through it all",
    run(["git", "merge-base", "--is-ancestor", start, "HEAD"], vault).code === 0 &&
      text(ADAPTER_DOC).includes(OWNER_EDIT) &&
      text("AGENTS.md").includes(OWNER_RULE) &&
      text("about/profile.md").includes(OWNER_FACT) &&
      must(["git", "status", "--porcelain"], vault).trim() === "",
  );
  untouched();
}
