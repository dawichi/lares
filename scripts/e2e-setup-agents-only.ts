/**
 * The agents-only journey of `bun run e2e:setup` (ADR 0026): `--ui none` from a throwaway release, as
 * setup/SETUP.md tells an agent to do it, with the shipped CLI, a real filtered `bun install` and an empty
 * package cache of its own.
 *
 * Everything lives under `<root>/agents-only`. Programs the journey must not need (Rust, Restic, the OS
 * credential store, the scheduler) are replaced on PATH by traps that record the call and fail.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { commandTimer } from "./command-timing.ts";

type Check = (name: string, ok: boolean, detail?: string) => void;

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

interface AppPackage {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

/** External (not workspace) packages that the given workspaces of `app` declare. */
function declared(app: string, workspaces: readonly string[]): string[] {
  const names = workspaces.flatMap((workspace) => {
    const pkg = JSON.parse(readFileSync(join(app, workspace, "package.json"), "utf8")) as AppPackage;
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  });
  return [...new Set(names.filter((n) => !n.startsWith("@lares/")))].sort();
}

/** The frontend-only packages of the app: what an agents-only install must neither download nor link. */
export function dashboardPackages(app: string): string[] {
  const needed = new Set(declared(app, [".", "cli", "core"]));
  return declared(app, ["desktop/ui"]).filter((n) => !needed.has(n));
}

const entries = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);

/** Package names in Bun's isolated store (`node_modules/.bun/<name>@<version>`, `/` written as `+`). */
export function storedPackages(app: string): string[] {
  const names = entries(join(app, "node_modules/.bun")).flatMap((entry) => {
    const at = entry.indexOf("@", 1);
    return at < 0 ? [] : [entry.slice(0, at).replace("+", "/")];
  });
  return [...new Set(names.filter((n) => !n.startsWith("@lares/")))].sort();
}

/** Package names in a Bun download cache (`<name>@<version>…` or `<name>/`, scoped names one level down). */
function cachedPackages(cache: string): string[] {
  const names = entries(cache).flatMap((entry) =>
    entry.startsWith("@") ? entries(join(cache, entry)).map((inner) => `${entry}/${inner}`) : [entry],
  );
  // Registry metadata (`*.npm`) is not a downloaded package.
  return [...new Set(names.filter((n) => !n.endsWith(".npm")).map((n) => n.replace(/(?<=.)@\d.*$/, "")))].sort();
}

/** Folders a UI or native build writes, anywhere in the app (installed packages aside). */
function buildOutput(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (!e.isDirectory() || e.name === "node_modules") return [];
    const path = join(dir, e.name);
    return e.name === "dist" || e.name === "target" ? [path] : buildOutput(path);
  });
}

export function agentsOnlyPhase(o: {
  readonly root: string;
  readonly release: string;
  readonly tag: string;
  readonly check: Check;
  readonly timer: ReturnType<typeof commandTimer>;
}): void {
  const { check, tag, timer } = o;
  const base = join(o.root, "agents-only");
  const home = join(base, "home");
  const vault = join(home, "brain");
  const bin = join(home, ".local/bin");
  const cache = join(base, "bun-cache");
  const checkout = join(base, "release");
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
    PATH: [traps, bin, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  };
  writeFileSync(env["GIT_CONFIG_GLOBAL"] as string, "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");

  const run = (cmd: string[], cwd: string, input?: string, extra: Record<string, string> = {}) => {
    const r = timer.sync(
      cmd,
      () =>
        Bun.spawnSync(cmd, {
          cwd,
          env: { ...env, ...extra },
          ...(input === undefined ? {} : { stdin: Buffer.from(input) }),
        }),
      (result) => result.exitCode,
    );
    return { code: r.exitCode, out: r.stdout.toString(), all: `${r.stdout.toString()}${r.stderr.toString()}` };
  };
  const must = (cmd: string[], cwd: string, input?: string, extra: Record<string, string> = {}): string => {
    const r = run(cmd, cwd, input, extra);
    if (r.code !== 0) throw new Error(`${cmd.join(" ")} (exit ${r.code}):\n${r.all}`);
    return r.out;
  };

  must(["git", "clone", "-q", "--no-hardlinks", o.release, checkout], base);
  must(["git", "remote", "remove", "origin"], checkout);
  const releaseApp = join(checkout, "template/.lares/app");
  const wanted = declared(releaseApp, [".", "cli", "core"]);
  const frontend = dashboardPackages(releaseApp);
  check("agents only: the download cache starts empty", readdirSync(cache).length === 0);
  // Exactly the command of setup/SETUP.md, step 4.
  must(["bun", "install", "--frozen-lockfile", "--filter", "@lares/cli", "--filter", "@lares/core"], releaseApp);

  const setupCommand = [
    "bun",
    join(releaseApp, "cli/src/main.ts"),
    "setup",
    "--source",
    checkout,
    "--tag",
    tag,
    "--commit",
    must(["git", "rev-parse", "HEAD"], checkout).trim(),
    "--vault",
    vault,
    "--name",
    "brain",
    "--timezone",
    "UTC",
    "--backup",
    "external",
    "--agents",
    "claude-code,codex",
    "--ui",
    "none",
    "--date",
    "2026-12-07",
  ];
  const preview = run([...setupCommand, "--plan"], base);
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(preview.out)?.[1] ?? "";
  check(
    "agents only: the preview names the filtered install and writes nothing",
    preview.code === 0 &&
      digest !== "" &&
      preview.out.includes("--filter @lares/cli --filter @lares/core") &&
      !existsSync(vault),
    preview.all,
  );
  const installed = run([...setupCommand, "--approve", `setup:${digest}`], base);
  check("agents only: the shipped `lares setup --ui none` succeeds", installed.code === 0, installed.all);

  const app = join(vault, ".lares/app");
  for (const [where, dir] of [
    ["release checkout", releaseApp],
    ["brain", app],
  ] as const) {
    check(
      `agents only: the ${where} holds only CLI and core packages (${wanted.join(", ")})`,
      storedPackages(dir).join() === wanted.join() && !existsSync(join(dir, "desktop/ui/node_modules")),
      storedPackages(dir).join(),
    );
  }
  const downloaded = cachedPackages(cache);
  check(
    `agents only: none of the ${frontend.length} dashboard packages was downloaded`,
    frontend.length > 5 && wanted.every((n) => downloaded.includes(n)) && !downloaded.some((n) => frontend.includes(n)),
    downloaded.join(),
  );
  check(
    "agents only: no UI or native build output",
    buildOutput(app).length === 0 && buildOutput(releaseApp).length === 0 && !existsSync(cargoTarget),
    [...buildOutput(app), ...buildOutput(releaseApp)].join("\n"),
  );
  const manifest = Bun.YAML.parse(readFileSync(join(vault, ".lares/manifest.yaml"), "utf8")) as {
    dashboard?: { ui?: string };
  };
  check("agents only: manifest.yaml records dashboard.ui: none", manifest.dashboard?.ui === "none");

  const lares = join(bin, "lares");
  const doctor = run([lares, "doctor", "--json"], vault);
  check(
    "agents only: `lares doctor` reports no errors",
    doctor.code === 0 && (JSON.parse(doctor.out) as { summary: { errors: number } }).summary.errors === 0,
    doctor.all,
  );

  // Agent operation, through the commands the installed adapters register, with each agent's native payload.
  const hookCommand = (file: string, event: string): string => {
    const config = JSON.parse(readFileSync(join(vault, file), "utf8")) as {
      hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
    };
    const command = config.hooks[event]?.[0]?.hooks[0]?.command;
    if (command === undefined) throw new Error(`${file} has no ${event} hook`);
    return command;
  };
  const agentHook = (file: string, event: string, payload: Record<string, unknown>) =>
    run(
      ["sh", "-c", hookCommand(file, event)],
      vault,
      JSON.stringify({ session_id: "e2e-agents-only", cwd: vault, hook_event_name: event, ...payload }),
      { CLAUDE_PROJECT_DIR: realpathSync(vault) },
    );
  for (const file of [".claude/settings.json", ".codex/hooks.json"]) {
    const started = agentHook(file, "SessionStart", { source: "startup" });
    check(
      `agents only: the ${file} session start gives the agent its context`,
      started.code === 0 && started.out.includes("additionalContext") && !started.out.includes("failed"),
      started.all,
    );
  }
  const profile = join(vault, "about/profile.md");
  const text = `${readFileSync(profile, "utf8")}\nPrefers quokka-themed reminders (2026-12-07).\n`;
  const write = { tool_name: "Write", tool_input: { file_path: profile, content: text } };
  const before = agentHook(".claude/settings.json", "PreToolUse", write);
  check("agents only: the agent's write is allowed", before.code === 0 && !before.out.includes('"deny"'), before.all);
  writeFileSync(profile, text);
  const after = agentHook(".claude/settings.json", "PostToolUse", write);
  check("agents only: the post-write hook accepts it", after.code === 0, after.all);
  const found = run([lares, "context", "quokka", "--json"], vault);
  check(
    "agents only: `lares context` finds the new note with its source",
    found.code === 0 && found.out.includes('"about/profile.md"'),
    found.all,
  );
  const head = must(["git", "rev-parse", "HEAD"], vault);
  const ended = agentHook(".claude/settings.json", "Stop", { stop_hook_active: false });
  check(
    "agents only: turn end commits the agent's work through the Git hooks",
    ended.code === 0 &&
      must(["git", "rev-parse", "HEAD"], vault) !== head &&
      must(["git", "status", "--porcelain"], vault).trim() === "",
    ended.all,
  );
  check("agents only: no dashboard packages after agent use", storedPackages(app).join() === wanted.join());
  check(
    "agents only: Rust, Restic, the credential store and the scheduler were never called",
    !existsSync(trapped),
    existsSync(trapped) ? readFileSync(trapped, "utf8") : "",
  );
}
