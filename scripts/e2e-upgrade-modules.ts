/**
 * The stock modules in the upgrade rehearsal (scripts/e2e-upgrade.ts): the owner's own edits to their files, and the
 * checks that an upgraded vault still runs them. Pure functions on text, so `scripts/e2e-upgrade-modules.test.ts`
 * covers them without the network.
 */
import { parseYamlMapping, satisfies } from "../template/.lares/app/core/src/index.ts";

export const STOCK_MODULES = ["media-log", "finance-ledger"] as const;

/** Marks every line the rehearsal adds to a module's files, so the check can tell the owner's text from the release's. */
export const OWNER_NOTE = "owner note (e2e)";

/**
 * The range an owner pins a module to: from the release they run (`base`) up to, but not including, the one the
 * rehearsal upgrades to (`target`), both without their v. The lower bound is the owner's own release so the pin stays
 * an edit at a minor boundary, where a stock range already ends at `<target-0`.
 */
export const pinnedRange = (base: string, target: string): string => `>=${base} <${target}-0`;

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
 * accept itself; from 0.6 on, a 0.x minor series is also checked at its edges (its beta and first stable release in,
 * the next minor out), because each new minor has to move the stock modules' bound.
 */
export function rangeExpectations(version: string): { accepts: string[]; rejects: string[] } {
  const minor = Number(/^0\.(\d+)\.\d+(?:-.+)?$/.exec(version)?.[1]);
  if (!(minor >= 6)) return { accepts: [version], rejects: [] };
  const next = `0.${minor + 1}.0`;
  return { accepts: [...new Set([version, `0.${minor}.0-beta`, `0.${minor}.0`])], rejects: [`${next}-beta`, next] };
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
