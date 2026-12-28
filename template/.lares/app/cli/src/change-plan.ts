/** Shared review gate for setup, upgrade and reset. Digests bind file bytes, modes and release inputs. */
import { createInterface } from "node:readline/promises";
import { type FileImage, safePath } from "./release.ts";

export interface Change {
  readonly path: string;
  readonly before: FileImage | null;
  readonly after: FileImage | null;
}

export interface ChangePlan {
  readonly digest: string;
  readonly summary: string;
  readonly sensitive: boolean;
  readonly changes: readonly Change[];
}

export function securityArea(change: Change): string | null {
  const { path, before, after } = change;
  if (
    /^(?:\.lares\/(?:hooks|adapters|bin)|\.claude|\.codex|\.agents)\//.test(path) ||
    /\/(?:git-floor|hook|bash-policy|turn-state|turn-update|record|workspaces|export|scan|git-index-reader|secrets)\.ts$/.test(
      path,
    ) ||
    /^\.lares\/app\/(?:cli\/src\/(?:main|doctor|safety|process|file)\.ts|core\/src\/(?:index\.ts|safety\/))/.test(
      path,
    ) ||
    path.startsWith(".lares/app/cli/src/adapters/")
  )
    return "Hooks and agent integrations";
  if (/(?:^|\/)(?:bun\.lock|Cargo\.lock|Cargo\.toml|package\.json|bunfig\.toml|rust-toolchain\.toml)$/.test(path))
    return "Dependencies and toolchains";
  if (
    /^\.lares\/app\/(?:desktop\/(?:vault-access|src-tauri)\/|cli\/src\/serve\/)/.test(path) ||
    /\/(?:dashboard|dashboard-allow|macos-app|ui)\.ts$/.test(path) ||
    path.endsWith("/desktop/ui/public/harden.js") ||
    /(?:^|\/)permissions\//.test(path)
  )
    return "Dashboard access, capabilities and permissions";
  if (path === ".lares/manifest.yaml") {
    // The evolution planner updates version fields only. An explicit config edit still counts.
    const options = (file: FileImage | null) =>
      file?.bytes.toString("utf8").match(/^dashboard:[\s\S]*?(?=^\S|(?![\s\S]))/m)?.[0];
    if (options(before) !== options(after)) return "Dashboard access, capabilities and permissions";
  }
  if ((before?.executable ?? false) !== (after?.executable ?? false)) return "Executable permissions";
  return null;
}

const hash = (file: FileImage | null) =>
  file === null
    ? null
    : [new Bun.CryptoHasher("sha256").update(file.bytes).digest("hex"), file.executable, file.symlink ?? null];

function lines(file: FileImage | null): number {
  return file === null || file.symlink !== undefined || file.bytes.includes(0)
    ? 0
    : file.bytes
        .toString("utf8")
        .split("\n")
        .filter((_, i, all) => i < all.length - 1 || all[i] !== "").length;
}

function packageIds(path: string, file: FileImage | null): Set<string> {
  const text = file?.bytes.toString("utf8") ?? "";
  if (path.endsWith("/Cargo.lock")) {
    return new Set([...text.matchAll(/^name = "([^"]+)"\nversion = "([^"]+)"/gm)].map((m) => `${m[1]}@${m[2]}`));
  }
  if (path.endsWith("/bun.lock")) {
    return new Set([...text.matchAll(/^\s*"[^"\n]+": \["([^"\n]+)"/gm)].map((m) => m[1] as string));
  }
  return new Set();
}

function packageSummary(change: Change): string[] {
  const before = packageIds(change.path, change.before);
  const after = packageIds(change.path, change.after);
  const describe = (left: Set<string>, right: Set<string>, action: string) => {
    const ids = [...left].filter((value) => !right.has(value)).sort();
    return ids.length === 0 ? [] : [reviewText(`    ${action}: ${ids.join(", ")}`)];
  };
  return [...describe(before, after, "Removed"), ...describe(after, before, "Added")];
}

export function reviewText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, (character) => (character === "\n" || character === "\t" ? character : ""));
}

export function reviewPlan(
  title: string,
  context: readonly string[],
  input: readonly Change[],
  guides: readonly string[] = [],
): ChangePlan {
  const changes = [...input].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const digest = new Bun.CryptoHasher("sha256")
    .update(
      JSON.stringify([
        title,
        context,
        changes.map(({ path, before, after }) => [path, hash(before), hash(after)]),
        guides,
      ]),
    )
    .digest("hex");
  const grouped = new Map<string, string[]>();
  let sensitive = false;
  for (const change of changes) {
    safePath(change.path);
    const security = securityArea(change);
    sensitive ||= security !== null;
    const component = change.path.startsWith(".lares/app/desktop/ui/")
      ? "ui"
      : (/^\.lares\/(?:app\/)?([^/]+)\//.exec(change.path)?.[1] ?? "Vault framework");
    const area = security ?? component;
    const list = grouped.get(area) ?? [];
    const size = `${lines(change.before)} → ${lines(change.after)} lines, ${change.before?.bytes.length ?? 0} → ${change.after?.bytes.length ?? 0} bytes`;
    list.push(
      `  ${change.before === null ? "add" : change.after === null ? "remove" : "modify"} ${change.path} (${size})`,
    );
    list.push(...packageSummary(change));
    grouped.set(area, list);
  }
  const summary = [
    reviewText(title),
    ...context.map(reviewText),
    "",
    ...[...grouped].flatMap(([area, entries]) => [area, ...entries]),
    ...(changes.length === 0 ? ["No file changes."] : []),
    ...(guides.length > 0 ? ["", "Migration guides (instructions for review):", ...guides.map(reviewText)] : []),
    "",
    `Plan digest: ${digest}`,
    sensitive
      ? "Security-relevant changes. Apply in your own terminal and confirm the digest there."
      : `Ordinary changes. After approval in chat, the agent can apply with --approve ordinary:${digest}.`,
  ].join("\n");
  return { digest, summary, sensitive, changes };
}

export type Confirm = (plan: ChangePlan) => Promise<boolean>;

export const terminalConfirm: Confirm = async (plan) => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const reader = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const prefix = plan.digest.slice(0, 12);
  try {
    console.log(plan.summary);
    return (
      (await reader.question(`Type the first 12 characters of the digest (${prefix}) to apply: `)).trim() === prefix
    );
  } catch {
    return false; // Ctrl+C or Ctrl+D at the prompt: declined
  } finally {
    reader.close();
  }
};
