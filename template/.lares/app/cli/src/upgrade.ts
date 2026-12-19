import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  compareVersions,
  hashFile,
  LOCK_PATH,
  MANIFEST_PATH,
  normalizeForHash,
  parseLock,
  parseYamlMapping,
  type UpstreamLock,
  updateManifestVersions,
} from "@lares/core";
import type { Change } from "./change-plan.ts";
import { mergeImages, readImage, safeLocation, sameImage, skillLink } from "./evolution-files.ts";
import { sha256, writeUpstreamLock } from "./lock.ts";
import { type FileImage, type ReleaseCache, releaseFramework, textImage } from "./release.ts";

type ModuleEntry = { name: string; version: string; source: "upstream" | "local" };
const APP_FILE = /^\.lares\/app\//;
const CORE_SCHEMA = /^\.lares\/schemas\/(?:datasets|types|registries)\/[a-z0-9-]+\.(?:resource|schema)\.json$/;

export function loadLock(vault: string): UpstreamLock {
  const lock = parseLock(readImage(vault, LOCK_PATH)?.bytes.toString("utf8") ?? "");
  if (!lock.ok) throw new Error("Missing or unreadable upstream.lock.");
  return lock.lock;
}

export function loadManifest(vault: string) {
  const file = readImage(vault, MANIFEST_PATH);
  const manifest = parseYamlMapping(file?.bytes.toString("utf8") ?? "");
  if (file === null || !manifest.ok || !Array.isArray(manifest.value["modules"]))
    throw new Error("Invalid vault manifest.");
  const entries = manifest.value["modules"] as unknown[];
  const valid = (e: unknown): e is ModuleEntry =>
    typeof e === "object" &&
    e !== null &&
    "name" in e &&
    typeof e.name === "string" &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(e.name) &&
    "version" in e &&
    typeof e.version === "string" &&
    "source" in e &&
    (e.source === "upstream" || e.source === "local");
  if (!entries.every(valid) || new Set(entries.map((e) => e.name)).size !== entries.length)
    throw new Error("Invalid module entries in manifest.");
  return {
    file,
    value: manifest.value,
    entries,
    upstream: entries.filter((e) => e.source === "upstream").map((e) => e.name),
  };
}

export function releaseRoots(modules: readonly string[]): string[] {
  return ["template/.lares", "migrations", ...modules.map((name) => `modules/${name}`)];
}

export function checkedBase(
  cache: ReleaseCache,
  source: string,
  local: boolean,
  lock: UpstreamLock,
  modules: string[],
) {
  const commit = cache.fetch(source, lock.upstream.tag, local);
  if (commit !== lock.upstream.commit) throw new Error("The old tag no longer points to the commit in upstream.lock.");
  const tree = cache.files(commit, releaseRoots(modules));
  const { files } = releaseFramework(tree, modules);
  if (files.size !== lock.files.size) throw new Error("The installed lock inventory does not match the base release.");
  for (const [path, saved] of lock.files) {
    const file = files.get(path);
    if (file === undefined || hashFile(file.bytes.toString("utf8"), sha256) !== saved)
      throw new Error("An upstream.lock hash does not match the pinned release.");
  }
  return files;
}

/** Same bytes and mode, or the same text after line-ending normalization (as the merge treats them). */
function equivalent(a: FileImage | null, b: FileImage | null): boolean {
  if (sameImage(a, b)) return true;
  if (a === null || b === null || a.executable !== b.executable) return false;
  const text = (file: FileImage) =>
    file.symlink !== undefined || file.bytes.includes(0) ? null : normalizeForHash(file.bytes.toString("utf8"));
  const left = text(a);
  return left !== null && left === text(b);
}

export type Overlap = { path: string; kind: "identical" | "merged" | "conflict" };

/**
 * A locally modified app file that the release also changes. Never a reason to discard local work: the plan only
 * names it so the owner's agent can compare it with CUSTOM.md and the release notes. Null when there is no overlap.
 */
export function overlapKind(
  path: string,
  base: FileImage | null,
  ours: FileImage | null,
  theirs: FileImage | null,
  merges: boolean,
): Overlap["kind"] | null {
  if (!APP_FILE.test(path) || ours === null || equivalent(ours, base) || equivalent(base, theirs)) return null;
  return equivalent(ours, theirs) ? "identical" : merges ? "merged" : "conflict";
}

const OVERLAP_NOTE: Record<Overlap["kind"], string> = {
  identical: "your edit already equals the release; no change planned",
  merged: "your edits and the release's merged cleanly; check that nothing is now duplicated",
  conflict: "your edits and the release's overlap; resolve before planning again",
};

export function overlapLines(overlaps: readonly Overlap[]): string[] {
  if (overlaps.length === 0) return [];
  return [
    "Local edits overlap this release. Nothing is discarded or reset. Compare each with .lares/app/CUSTOM.md, the migration guides and the release diff, including the same feature built in other files:",
    ...[...overlaps]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((o) => `  ${o.kind}: ${o.path} (${OVERLAP_NOTE[o.kind]})`),
  ];
}

const AGENT_CONFIGS = [
  [".lares/adapters/claude-code/settings.json", ".claude/settings.json", ".claude/skills"],
  [".lares/adapters/codex/hooks.json", ".codex/hooks.json", ".agents/skills"],
] as const;

function exists(vault: string, path: string): boolean {
  try {
    lstatSync(safeLocation(vault, path));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function agentChanges(
  vault: string,
  base: ReadonlyMap<string, FileImage>,
  next: ReadonlyMap<string, FileImage>,
  merged: ReadonlyMap<string, FileImage | null>,
  scratch: string,
): Change[] {
  const changes: Change[] = [];
  for (const [template, config, dir] of AGENT_CONFIGS) {
    const current = readImage(vault, config);
    if (current === null) continue;
    const planned = mergeImages(scratch, base.get(template) ?? null, current, merged.get(template) ?? null);
    if (!sameImage(current, planned)) changes.push({ path: config, before: current, after: planned });
    const skillPaths = new Set(
      [...base.keys(), ...next.keys()].filter((path) => /^\.lares\/skills\/[^/]+\/SKILL\.md$/.test(path)),
    );
    for (const path of skillPaths) {
      const name = path.split("/")[2] as string;
      const previous = base.get(path);
      const future = merged.get(path) ?? null;
      const dirPath = `${dir}/${name}`;
      const present = exists(vault, dirPath);
      const pointer = present ? lstatSync(safeLocation(vault, dirPath)).isDirectory() : process.platform === "win32";
      const link = (text: FileImage) => skillLink(dir, name, text.bytes.toString("utf8"), pointer);
      const old = previous === undefined ? null : link(previous);
      const updated = future === null ? null : link(future);
      const dest = updated?.path ?? old?.path;
      if (dest === undefined) continue;
      const actual = readImage(vault, dest, true);
      if (sameImage(actual, updated?.file ?? null) || (actual === null && old !== null)) continue;
      if (!sameImage(actual, old?.file ?? null)) throw new Error(`Skill installation conflicts at ${dest}.`);
      changes.push({ path: dest, before: actual, after: updated?.file ?? null });
    }
  }
  return changes;
}

export function upgradeChanges(vault: string, cache: ReleaseCache, source: string, local: boolean, tag: string) {
  const lock = loadLock(vault);
  const manifest = loadManifest(vault);
  if ((compareVersions(tag.slice(1), lock.upstream.tag.slice(1)) ?? 0) <= 0)
    throw new Error("Choose a newer release tag.");
  const old = checkedBase(cache, source, local, lock, manifest.upstream);
  const commit = cache.fetch(source, tag, local);
  cache.checkTag(tag, commit);
  const tree = cache.files(commit, releaseRoots(manifest.upstream));
  const next = releaseFramework(tree, manifest.upstream);
  const guides = [...tree]
    .filter(([p]) => /^migrations\/v[^/]+\.md$/.test(p))
    .map(([p, file]) => ({ p, tag: p.slice("migrations/".length, -3), file }))
    .filter(
      (g) =>
        (compareVersions(g.tag.slice(1), lock.upstream.tag.slice(1)) ?? 0) > 0 &&
        (compareVersions(g.tag.slice(1), tag.slice(1)) ?? 1) <= 0,
    )
    .sort((a, b) => compareVersions(a.tag.slice(1), b.tag.slice(1)) ?? 0);
  if (!guides.some((g) => g.tag === tag)) throw new Error(`The release is missing migrations/${tag}.md.`);
  const changes: Change[] = [];
  const conflicts: string[] = [];
  const overlaps: Overlap[] = [];
  const merged = new Map<string, FileImage | null>();
  for (const path of new Set([...old.keys(), ...next.files.keys()])) {
    const base = old.get(path) ?? null;
    const ours = readImage(vault, path);
    const theirs = next.files.get(path) ?? null;
    if (base === null && ours !== null && theirs !== null && CORE_SCHEMA.test(path)) {
      conflicts.push(
        `${path}: new core reserved name. Rename your schema and update its references using migrations/${tag}.md.`,
      );
      continue;
    }
    try {
      const after = mergeImages(cache.dir, base, ours, theirs);
      merged.set(path, after);
      const kind = overlapKind(path, base, ours, theirs, true);
      if (kind !== null) overlaps.push({ path, kind });
      if (!sameImage(ours, after)) changes.push({ path, before: ours, after });
    } catch (error) {
      if (overlapKind(path, base, ours, theirs, false) !== null) overlaps.push({ path, kind: "conflict" });
      conflicts.push(`${path}: ${(error as Error).message}`);
    }
  }
  const guideText = guides.map(({ p, file }) => `--- ${p} ---\n${file.bytes.toString("utf8")}`);
  if (conflicts.length > 0)
    throw new Error(
      [
        "Upgrade stopped before writing any vault files. Local files are untouched.",
        ...conflicts,
        ...overlapLines(overlaps),
        ...guideText,
      ].join("\n"),
    );
  changes.push(...agentChanges(vault, old, next.files, merged, cache.dir));

  const config = merged.get(".lares/app/package.json");
  const manager =
    config === null || config === undefined
      ? null
      : (JSON.parse(config.bytes.toString("utf8")) as { packageManager?: string }).packageManager?.match(
          /^bun@(\d+\.\d+\.\d+)$/,
        );
  if (!manager?.[1]) throw new Error("The target app must pin its Bun version.");
  const versions = new Map<number, string>();
  for (const [index, entry] of manifest.entries.entries()) {
    const upstream = next.entries.find((n) => n.name === entry.name);
    if (upstream !== undefined) versions.set(index, upstream.version);
  }
  changes.push({
    path: MANIFEST_PATH,
    before: manifest.file,
    after: textImage(updateManifestVersions(manifest.file.bytes.toString("utf8"), tag.slice(1), manager[1], versions)),
  });
  // Serialize through the lock writer in the disposable cache.
  const snapshot = join(cache.dir, ".lares");
  const makeLock = () =>
    writeUpstreamLock(
      cache.dir,
      { ...lock.upstream, tag, commit },
      new Map([...next.files].map(([p, f]) => [p, f.bytes.toString("utf8")])),
    );
  // What the owner's agent reviews before approving (ADR 0021): the upstream diff of Lares's own files between
  // the recorded commit and the target, with the same rules as the review before setup.
  const review = [
    `Installed: ${lock.upstream.tag} at ${lock.upstream.commit} (recorded in upstream.lock)`,
    `Target: ${tag} at ${commit}`,
    `Review the changed Lares files before approving, in a clone of the release (the commits are not in the vault): git diff ${lock.upstream.commit} ${commit} -- ${releaseRoots(manifest.upstream).join(" ")}`,
    ...overlapLines(overlaps),
  ];
  return {
    changes,
    guideText,
    review,
    overlaps,
    commit,
    from: lock.upstream.commit,
    bun: manager[1],
    snapshot,
    makeLock,
  };
}

export function lockChange(vault: string, scratch: string): Change {
  return {
    path: LOCK_PATH,
    before: readImage(vault, LOCK_PATH),
    after: textImage(readFileSync(join(scratch, LOCK_PATH), "utf8")),
  };
}
