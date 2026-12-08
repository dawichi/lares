/**
 * Dependency confusion guard (2026-12-08). `@lares/*` packages exist only in this workspace; anyone can register
 * the `@lares` scope on a public registry. Fails (exit 1) unless:
 * - both install roots (the repository and the vault app, template/.lares/app) have a bunfig.toml that disables
 *   install at run time and points the `@lares` scope at a loopback address (fail closed);
 * - every `@lares/*` dependency in a workspace package.json is `workspace:*`;
 * - every `@lares/*` entry in each bun.lock is a workspace package;
 * - every installed node_modules/@lares/* is a link into the workspace, not a downloaded package;
 * - the `lares` shims pass the vault's bunfig to Bun (`--config`), so it applies from any working folder;
 * - every `bun install` in CI, /setup and the e2e test uses --frozen-lockfile.
 * Run by `bun run check` (CI and the local suite).
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";

const REPO = realpathSync(join(import.meta.dir, ".."));
export const ROOTS = [".", "template/.lares/app"];
const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** The bunfig rules: auto-install off, the @lares scope on loopback. */
export function bunfigProblems(path: string, text: string): string[] {
  let config: Record<string, unknown>;
  try {
    config = Bun.TOML.parse(text) as Record<string, unknown>;
  } catch (e) {
    return [`${path}: not valid TOML (${e instanceof Error ? e.message : String(e)})`];
  }
  const install = (config["install"] ?? {}) as Record<string, unknown>;
  const scopes = (install["scopes"] ?? {}) as Record<string, unknown>;
  const scope = scopes["@lares"];
  const url = typeof scope === "string" ? scope : (scope as { url?: unknown } | undefined)?.url;
  const problems: string[] = [];
  if (install["auto"] !== "disable") problems.push(`${path}: [install] auto must be "disable"`);
  if (typeof url !== "string" || !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) {
    problems.push(`${path}: [install.scopes] "@lares" must point at a loopback address (http://127.0.0.1:<port>/)`);
  }
  return problems;
}

/** Every `@lares/*` dependency must come from the workspace. */
export function manifestProblems(path: string, manifest: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const field of DEP_FIELDS) {
    const deps = (manifest[field] ?? {}) as Record<string, unknown>;
    for (const [name, spec] of Object.entries(deps)) {
      if (name.startsWith("@lares/") && spec !== "workspace:*") {
        problems.push(`${path}: ${field}.${name} is ${JSON.stringify(spec)}, must be "workspace:*"`);
      }
    }
  }
  return problems;
}

/** Every `@lares/*` mention in a bun.lock must be a workspace one (a version spec or a resolved package). */
export function lockProblems(path: string, text: string): string[] {
  const problems: string[] = [];
  for (const [line, n] of text.split("\n").map((l, i) => [l, i + 1] as const)) {
    for (const m of line.matchAll(/"(@lares\/[^"]+)":\s*(\[\s*"([^"]*)"|"([^"]*)")/g)) {
      const resolved = m[3];
      const spec = m[4];
      const ok = resolved !== undefined ? resolved.startsWith(`${m[1]}@workspace:`) : spec === "workspace:*";
      if (!ok) problems.push(`${path}:${n}: ${m[1]} is not a workspace package (${resolved ?? spec})`);
    }
  }
  return problems;
}

function workspaceManifests(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".git", "target", "dist", "demo-vault"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === "package.json") out.push(path);
    }
  };
  walk(root);
  return out;
}

function installedProblems(root: string): string[] {
  const dir = join(root, "node_modules/@lares");
  if (!existsSync(dir)) return [];
  const problems: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const shown = relative(REPO, path);
    if (!lstatSync(path).isSymbolicLink()) {
      problems.push(`${shown}: an installed package, not a link into the workspace`);
      continue;
    }
    const target = realpathSync(path);
    if (!target.startsWith(root + sep) || target.split(sep).includes("node_modules")) {
      problems.push(`${shown}: links outside the workspace (${target})`);
    }
  }
  return problems;
}

/** Every `bun install` must be frozen. */
export function installCommandProblems(path: string, text: string): string[] {
  return text
    .split("\n")
    .map((line, i) => [line, i + 1] as const)
    .filter(
      ([line]) =>
        /bun["', ]+install\b/.test(line) && !line.includes("--frozen-lockfile") && !/^\s*(\*|\/\/|#)/.test(line),
    )
    .map(([line, n]) => `${path}:${n}: bun install without --frozen-lockfile: ${line.trim()}`);
}

export function checkRepository(): string[] {
  const problems: string[] = [];
  for (const root of ROOTS) {
    const abs = join(REPO, root);
    const bunfig = join(root, "bunfig.toml");
    problems.push(
      ...(existsSync(join(abs, "bunfig.toml"))
        ? bunfigProblems(bunfig, readFileSync(join(abs, "bunfig.toml"), "utf8"))
        : [`${bunfig}: missing`]),
    );
    if (existsSync(join(abs, "bun.lock"))) {
      problems.push(...lockProblems(join(root, "bun.lock"), readFileSync(join(abs, "bun.lock"), "utf8")));
    }
    problems.push(...installedProblems(abs));
  }
  for (const path of workspaceManifests(join(REPO, "template/.lares/app"))) {
    problems.push(...manifestProblems(relative(REPO, path), JSON.parse(readFileSync(path, "utf8"))));
  }
  problems.push(...manifestProblems("package.json", JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"))));
  const shims: [string, string][] = [
    ["template/.lares/bin/lares", '--config="$vault/.lares/app/bunfig.toml"'],
    ["template/.lares/bin/lares.cmd", '--config="%VAULT%\\.lares\\app\\bunfig.toml"'],
  ];
  for (const [path, flag] of shims) {
    if (!readFileSync(join(REPO, path), "utf8").includes(flag)) problems.push(`${path}: bun must run with ${flag}`);
  }
  for (const path of [".github/workflows/ci.yml", "template/.lares/app/cli/src/setup.ts", "scripts/e2e-setup.ts"]) {
    problems.push(...installCommandProblems(path, readFileSync(join(REPO, path), "utf8")));
  }
  return problems;
}

if (import.meta.main) {
  const problems = checkRepository();
  if (problems.length > 0) {
    console.error(`✗ @lares scope guard:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log("✓ @lares/* resolves only to the workspace; installs are frozen.");
}
