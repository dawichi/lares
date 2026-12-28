/**
 * The stock modules in the upgrade rehearsal (scripts/e2e-upgrade.ts): the owner's own edits to their files, and the
 * checks that an upgraded vault still runs them. Pure functions on text, so `scripts/e2e-upgrade-modules.test.ts`
 * covers them without the network.
 */
import { parseYamlMapping, satisfies } from "../template/.lares/app/core/src/index.ts";

export const STOCK_MODULES = ["media-log", "finance-ledger"] as const;

/** Marks every line the rehearsal adds to a module's files, so the check can tell the owner's text from the release's. */
export const OWNER_NOTE = "owner note (e2e)";

/** The range an owner pins a module to: every release before the one the rehearsal upgrades to (`target` without its v). */
export const pinnedRange = (target: string): string => `>=0.0.0 <${target}-0`;

export const moduleFile = (module: string, file = "module.yaml"): string => `.lares/modules/${module}/${file}`;

/** The vault files an owner customises for one stock module, each a framework file the upgrade merges. */
export function ownerFiles(module: string): { path: string; edit: (text: string) => string }[] {
  const note = (comment: (text: string) => string) => (text: string) =>
    `${comment(`${OWNER_NOTE}: reviewed for my vault`)}\n${text.trimEnd()}\n${comment(`${OWNER_NOTE}: kept across upgrades`)}\n`;
  const yaml = note((text) => `# ${text}`);
  const markdown = note((text) => `<!-- ${text} -->`);
  return [
    // At both ends, so the note and the release's change to the `lares` line (line 4) never touch.
    { path: moduleFile(module), edit: yaml },
    { path: moduleFile(module, "README.md"), edit: markdown },
    ...(module === "finance-ledger"
      ? [{ path: moduleFile(module, "importers/demo-bank.mapping.yaml"), edit: yaml }]
      : []),
  ];
}

/** The module's own `lares` range, or null when the file isn't a mapping with one. */
export function moduleRange(text: string): string | null {
  const parsed = parseYamlMapping(text);
  const range = parsed.ok ? parsed.value["lares"] : undefined;
  return typeof range === "string" ? range : null;
}

/** The module descriptor with its `lares` range replaced, as an owner who pinned the module would have it. */
export function pinRange(text: string, range: string): string {
  const pinned = text.replace(/^lares:.*$/m, `lares: "${range}"`);
  if (pinned === text) throw new Error("The descriptor has no lares line to pin.");
  return pinned;
}

/** The text without the lines the rehearsal added. */
export function withoutOwnerNotes(text: string): string {
  return text
    .split("\n")
    .filter((line) => !line.includes(OWNER_NOTE))
    .join("\n");
}

/**
 * Which versions a stock module's range must accept and refuse once the vault runs `version`. Every release must
 * accept itself; the 0.6 series is also checked at its edges (both of its pre-releases and the stable release in,
 * the next minor out), because that is the bound the stock modules had to move.
 */
export function rangeExpectations(version: string): { accepts: string[]; rejects: string[] } {
  const series = /^0\.6\.\d+(?:-.+)?$/.test(version);
  return series
    ? { accepts: [...new Set([version, "0.6.0-beta", "0.6.0"])], rejects: ["0.7.0-beta", "0.7.0"] }
    : { accepts: [version], rejects: [] };
}

/** What the vault's installed modules say about themselves; names every problem, or none when they agree. */
export function moduleProblems(input: {
  /** The vault's `manifest.yaml`. */
  manifest: string;
  /** Module name → the vault's `.lares/modules/<name>/module.yaml`. */
  modules: Readonly<Record<string, string>>;
  /** The edges the ranges must have (after an upgrade); the manifest's own version is always checked. */
  expect?: { accepts: readonly string[]; rejects: readonly string[] };
}): string[] {
  const problems: string[] = [];
  const manifest = parseYamlMapping(input.manifest);
  if (!manifest.ok) return ["manifest.yaml can't be read"];
  const lares = String(manifest.value["lares"]);
  const listed = new Map<string, { version: unknown; source: unknown }>(
    ((manifest.value["modules"] as { name: string; version: unknown; source: unknown }[] | undefined) ?? []).map(
      (entry) => [entry.name, entry],
    ),
  );
  for (const [name, text] of Object.entries(input.modules)) {
    const entry = listed.get(name);
    if (entry === undefined) problems.push(`${name}: not listed in manifest.yaml`);
    else if (entry.source !== "upstream") problems.push(`${name}: listed with source ${String(entry.source)}`);
    const descriptor = parseYamlMapping(text);
    if (!descriptor.ok) {
      problems.push(`${name}: module.yaml can't be read`);
      continue;
    }
    if (entry !== undefined && entry.version !== descriptor.value["version"])
      problems.push(
        `${name}: manifest.yaml has ${String(entry.version)}, module.yaml ${String(descriptor.value["version"])}`,
      );
    const range = moduleRange(text);
    if (range === null) {
      problems.push(`${name}: module.yaml has no lares range`);
      continue;
    }
    if (satisfies(lares, range) !== true) problems.push(`${name}: requires Lares ${range}; the vault runs ${lares}`);
    for (const version of input.expect?.accepts ?? [])
      if (satisfies(version, range) !== true) problems.push(`${name}: ${range} refuses ${version}`);
    for (const version of input.expect?.rejects ?? [])
      if (satisfies(version, range) !== false) problems.push(`${name}: ${range} accepts ${version}`);
  }
  for (const name of STOCK_MODULES) if (!(name in input.modules)) problems.push(`${name}: not installed in the vault`);
  return problems;
}
