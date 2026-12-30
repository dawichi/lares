/**
 * The agents-only upgrade of `bun run e2e:upgrade` (ADR 0026): the working tree sets up a `--ui none` vault and
 * upgrades it to a following release that exists only as a tag in a throwaway clone. No published release before
 * the working tree has `--ui`, so this is separate from the upgrades from published releases.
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
const TRAPS = ["cargo", "rustc", "rustup", "restic", "security", "secret-tool", "launchctl", "systemctl", "crontab"];
const OWNER_RULE = "- The owner's own rule: answer in short sentences.";
const OWNER_FACT = "Prefers quokka-themed reminders.";
const RELEASE_LINE = "<!-- A line the next release adds. -->";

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

export function agentsOnlyUpgrade(o: { readonly root: string; readonly release: string; readonly tag: string }): void {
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
  check(
    "Rust, Restic, the credential store and the scheduler were never called",
    !existsSync(trapped),
    existsSync(trapped) ? readFileSync(trapped, "utf8") : "",
  );
}
