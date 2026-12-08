import { CUSTOM_PATH, customizedPaths } from "@lares/core";
import type { Change } from "./change-plan.ts";
import { appFiles, readImage, sameImage } from "./evolution-files.ts";
import { type FileImage, textImage } from "./release.ts";

const LICENSE = ".lares/app/LICENSE";
const inApp = (path: string) => path.startsWith(".lares/app/") && path !== CUSTOM_PATH;

export interface ResetSelection {
  readonly full: boolean;
  readonly paths: readonly string[];
  readonly features: readonly string[];
}

function customSections(text: string): { title: string; text: string; paths: Set<string> }[] {
  return text.split(/(?=^## [^\r\n]+$)/m).map((part) => ({
    title: /^## (.+)/.exec(part)?.[1]?.trim() ?? "",
    text: part,
    paths: customizedPaths(part),
  }));
}

export function resetChanges(vault: string, base: ReadonlyMap<string, FileImage>, selection: ResetSelection) {
  const notes = readImage(vault, CUSTOM_PATH);
  const text = notes?.bytes.toString("utf8") ?? "";
  const sections = customSections(text);
  const declared = customizedPaths(text);
  const available = appFiles(vault).filter(inApp);
  const locked = [...base.keys()].filter(inApp);
  const known = new Set([...locked, ...available.filter((path) => declared.has(path))]);
  const modified = [...known].filter((path) => !sameImage(readImage(vault, path), base.get(path) ?? null));
  if (!selection.full && selection.paths.length + selection.features.length === 0)
    return {
      changes: [],
      context: [
        "Choose --full, --path <path> or --feature <heading>.",
        ...sections.filter((s) => s.title).map((s) => `Feature: ${s.title}`),
        ...modified.map((p) => `Modified: ${p}`),
      ],
    };
  if (selection.full && (selection.paths.length > 0 || selection.features.length > 0))
    throw new Error("--full cannot be combined with a path or feature selection.");
  const unknown = available.filter((p) => !known.has(p));
  if (selection.full && unknown.length > 0)
    throw new Error(`Declare undeclared app additions in CUSTOM.md before resetting: ${unknown.join(", ")}`);
  const chosen = new Set(selection.full ? known : selection.paths);
  for (const feature of selection.features) {
    const matches = sections.filter((section) => section.title === feature);
    const section = matches[0];
    if (matches.length !== 1 || section === undefined) throw new Error("Choose a unique CUSTOM.md heading.");
    if (section.paths.size === 0 || [...section.paths].some((path) => !inApp(path)))
      throw new Error("A selected feature must list only app paths. Use --path for its app files.");
    for (const path of section.paths) if (known.has(path)) chosen.add(path);
  }
  for (const section of sections) {
    if (selection.full || selection.features.includes(section.title)) continue;
    const shared = [...section.paths].find((path) => chosen.has(path) && !selection.paths.includes(path));
    if (shared !== undefined)
      throw new Error(
        `The selected feature shares ${shared} with another feature. Select both features or choose the file explicitly.`,
      );
  }
  for (const path of chosen) if (!known.has(path)) throw new Error("A selected path is outside the reset inventory.");
  if (!base.has(LICENSE)) throw new Error("The locked release does not supply the app license.");
  chosen.add(LICENSE);
  const changes: Change[] = [];
  for (const path of chosen) {
    const before = readImage(vault, path);
    const after = base.get(path) ?? null;
    if (!sameImage(before, after)) changes.push({ path, before, after });
  }
  const retained = sections.filter(
    (s) =>
      s.paths.size === 0 ||
      [...s.paths].some((p) => !inApp(p)) ||
      (!selection.full && !selection.features.includes(s.title)),
  );
  const revised = retained.map((s) => s.text).join("");
  if (revised !== text)
    changes.push({ path: CUSTOM_PATH, before: notes, after: textImage(revised || "# Custom features\n") });
  return { changes, context: [] };
}
