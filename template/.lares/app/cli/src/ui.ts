/** Only reviewed, explicitly named presentation files cross from drafts to the compiled dashboard. */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { CUSTOM_PATH, customizedPaths, scanText } from "@lares/core";
import { type Change, reviewPlan } from "./change-plan.ts";
import { putImage, readImage, safeLocation, sameImage } from "./evolution-files.ts";
import { type FileImage, textImage } from "./release.ts";

const usage = [
  "lares ui plan | lares ui apply --approve ordinary:<digest>",
  "lares ui draft <path>... | lares ui plan <path>... | lares ui apply <path>... --approve ordinary:<digest>",
  "Paths are relative to .lares/app/desktop/ui/src (views/, components/, components/ui/, selected lib/ display models, styles.css, fonts.css).",
].join("\n");
const root = ".lares/app/desktop/ui/src/personal";
const files = ["Surface.tsx", "surface.css"];
const sourceRoot = ".lares/app/desktop/ui/src";
const editsRoot = "custom/ui/edits";
const editsHeading = "Dashboard source edits";
const maxBytes = 512 * 1024;
const maxPaths = 32;
/** Display-only helpers. Data loading (vault-model, knowledge-model, history, identity, links) stays out. */
const libModels = new Set([
  "lib/chart-theme.ts",
  "lib/agenda-model.ts",
  "lib/daily-model.ts",
  "lib/table-query.ts",
  "lib/status.ts",
  "lib/utils.ts",
]);
/** New imports may only reach these: presentation code, display models and pure helpers. */
const importableModules = new Set(["router.ts", "dates.ts"]);

const presentational = (path: string) =>
  /^(?:views|components|components\/ui)\/[A-Za-z0-9_-]+\.tsx$/.test(path) ||
  libModels.has(path) ||
  path === "styles.css" ||
  path === "fonts.css";

export function uiCommand(args: readonly string[], vault: string) {
  if (args.length === 1 && args[0] === "--help") return { code: 0, out: usage };
  const sourceMode =
    (args[0] === "draft" || args[0] === "plan") && args.length >= 2
      ? { verb: args[0], paths: args.slice(1), digest: null }
      : args[0] === "apply" && args.length >= 4 && args[args.length - 2] === "--approve"
        ? { verb: "apply", paths: args.slice(1, -2), digest: args[args.length - 1] ?? "" }
        : null;
  return sourceMode
    ? sourceEdits(sourceMode.verb as "draft" | "plan" | "apply", sourceMode.paths, sourceMode.digest, vault)
    : personalSurface(args, vault);
}

function personalSurface(args: readonly string[], vault: string) {
  const apply = args.length === 3 && args[0] === "apply" && args[1] === "--approve";
  if (!apply && !(args.length === 1 && args[0] === "plan")) return { code: 2, out: usage };
  const written: Change[] = [];
  try {
    const changes: Change[] = [];
    const notes = readImage(vault, CUSTOM_PATH);
    let doc = notes?.bytes.toString("utf8") ?? "# Custom features\n";
    const declared = customizedPaths(doc);
    const additions: string[] = [];
    for (const file of files) {
      const draft = `custom/ui/${file}`;
      const after = readImage(vault, draft);
      if (!after) continue;
      const path = `${root}/${file}`;
      const before = readImage(vault, path);
      if (!before) throw new Error("Missing UI base. Check the installed release.");
      const text = after.bytes.toString("utf8");
      if (
        after.executable ||
        after.bytes.length > 512 * 1024 ||
        text.includes("\0") ||
        !after.bytes.equals(Buffer.from(text)) ||
        scanText(draft, text).length
      )
        throw new Error("Expected plain, non-executable UTF-8 source up to 512 KiB without secret matches.");
      if (!sameImage(before, after)) {
        changes.push({ path, before, after });
        if (!declared.has(path)) additions.push(path);
      }
    }
    if (additions.length) {
      doc +=
        "\n## Personal dashboard " +
        additions.map((p) => p.split("/").pop()).join(" and ") +
        "\n\n" +
        additions.map((p) => `- \`${p}\``).join("\n") +
        "\n";
      changes.push({ path: CUSTOM_PATH, before: notes, after: textImage(doc) });
    }
    const plan = reviewPlan(
      "Personal dashboard",
      [
        `Vault: ${vault}`,
        "Review custom/ui/Surface.tsx and surface.css before approving. This code runs with dashboard access after a rebuild. No automatic build or commit.",
      ],
      changes,
    );
    if (!apply) return { code: 0, out: plan.summary };
    if (args[2] !== `ordinary:${plan.digest}`) throw new Error("The UI plan changed. Review it again.");
    for (const c of plan.changes) {
      if (!sameImage(readImage(vault, c.path), c.before)) throw new Error("A destination changed. Review it again.");
      putImage(vault, c.path, c.after);
      written.push(c);
    }
    return {
      code: 0,
      out: written.length
        ? "Applied. Review the diff, build and test, then commit the selected files through Git hooks."
        : "No changes.",
    };
  } catch (e) {
    for (const c of written.reverse()) {
      if (sameImage(readImage(vault, c.path), c.after)) putImage(vault, c.path, c.before);
    }
    return { code: 2, out: e instanceof Error ? e.message : usage };
  }
}

const sha = (file: FileImage) => new Bun.CryptoHasher("sha256").update(file.bytes).digest("hex");

function checkPaths(paths: readonly string[]): string[] {
  if (paths.length === 0 || paths.length > maxPaths) throw new Error(`Name 1 to ${maxPaths} source paths.\n${usage}`);
  for (const path of paths) {
    if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(path) || path.split("/").some((p) => p.startsWith(".")))
      throw new Error(`Not a relative source path: ${path}`);
    if (!presentational(path))
      throw new Error(
        `Not an editable dashboard source: ${path}. Only presentation views, components, selected display models, styles.css and fonts.css can be personalized.`,
      );
  }
  if (new Set(paths).size !== paths.length) throw new Error("A path is named twice.");
  return [...paths];
}

function activeSource(vault: string, rel: string): FileImage {
  const file = readImage(vault, `${sourceRoot}/${rel}`);
  if (!file) throw new Error(`No installed dashboard source at ${rel}.`);
  // On case-insensitive volumes Git still needs the exact tracked spelling.
  const source = safeLocation(vault, `${sourceRoot}/${rel}`);
  if (!readdirSync(dirname(source)).includes(basename(source)))
    throw new Error(`Use the installed filename's exact case for ${rel}.`);
  if (
    file.executable ||
    file.bytes.length > maxBytes ||
    file.bytes.includes(0) ||
    !file.bytes.equals(Buffer.from(file.bytes.toString("utf8")))
  )
    throw new Error(`Unexpected dashboard source at ${rel}. Check the installed release.`);
  return file;
}

const draftPath = (file: FileImage, rel: string) => `${editsRoot}/${sha(file)}/${rel}`;

/** Draft folders for this path whose base hash no longer matches the active source. */
function staleDrafts(vault: string, rel: string): string[] {
  let names: string[] = [];
  try {
    names = readdirSync(dirname(safeLocation(vault, `${editsRoot}/index`))).filter((name) =>
      /^[a-f0-9]{64}$/.test(name),
    );
  } catch {
    return [];
  }
  return names.filter((name) => {
    try {
      return readImage(vault, `${editsRoot}/${name}/${rel}`) !== null;
    } catch {
      return false;
    }
  });
}

const importSpecifiers = (text: string) =>
  new Set([...text.matchAll(/\b(?:from|import|require)\s*\(?\s*["']([^"'\n]+)["']/g)].map((m) => m[1] as string));

/** Uses of runtime boundaries. A draft may keep what the stock file has, never add more. */
const boundaryPatterns: readonly RegExp[] = [
  /\bfetch\s*\(/g,
  /XMLHttpRequest|WebSocket|EventSource|sendBeacon/g,
  /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/g,
  /\b(?:Shared)?Worker\b|serviceWorker/gi,
  /dangerouslySetInnerHTML|\.(?:inner|outer)HTML\b|insertAdjacentHTML|document\.write/g,
  /window\.open|\blocation\.(?:assign|replace|href)\b|\blocation\s*=/g,
  /\bimport\.meta\b|\binvoke\s*\(|__TAURI|@tauri-apps/g,
  /https?:\/\/|["'(]\/\/[a-z]/gi,
  /document\.cookie|localStorage|sessionStorage|indexedDB/g,
  /<\s*(?:script|iframe|object|embed|link|base)\b/gi,
];
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

function resolveImport(rel: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const parts = rel.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

function checkSource(rel: string, base: string, draft: string): void {
  if (rel.endsWith(".css")) {
    const refs = (text: string) =>
      new Set([
        ...[...text.matchAll(/url\(\s*["']?([^)"'\s]+)/g)].map((m) => m[1] as string),
        ...[...text.matchAll(/@import\s+(?:url\(\s*)?["']?([^"');\s]+)/g)].map((m) => m[1] as string),
      ]);
    const allowed = refs(base);
    for (const ref of refs(draft)) if (!allowed.has(ref)) throw new Error(`${rel} adds the resource reference ${ref}.`);
    if (
      /expression\s*\(|-moz-binding|behavior\s*:/i.test(draft) &&
      !/expression\s*\(|-moz-binding|behavior\s*:/i.test(base)
    )
      throw new Error(`${rel} adds a scripting construct.`);
    return;
  }
  if (/\bimport\s*\(\s*[^"'\s]/.test(draft)) throw new Error(`${rel} uses a computed import.`);
  const known = importSpecifiers(base);
  for (const specifier of importSpecifiers(draft)) {
    if (known.has(specifier)) continue;
    const local = resolveImport(rel, specifier);
    const ok =
      local === null
        ? specifier === "react" ||
          specifier === "react/jsx-runtime" ||
          /^lucide-react\/icons\/[a-z0-9-]+$/.test(specifier)
        : importableModules.has(local) || presentational(local);
    if (!ok)
      throw new Error(
        `${rel} adds the import ${specifier}. New imports are limited to presentation code, display models, react and lucide icons.`,
      );
  }
  for (const pattern of boundaryPatterns)
    if (count(draft, pattern) > count(base, pattern))
      throw new Error(`${rel} adds a runtime-boundary use (${pattern.source.slice(0, 40)}).`);
}

function readDraft(vault: string, rel: string, before: FileImage): FileImage {
  const path = draftPath(before, rel);
  const after = readImage(vault, path);
  if (!after) {
    const stale = staleDrafts(vault, rel);
    // A draft that matches the active source is an edit that was already applied.
    for (const name of stale) {
      const applied = readImage(vault, `${editsRoot}/${name}/${rel}`);
      if (applied && sameImage(before, applied)) return applied;
    }
    throw new Error(
      stale.length
        ? `The draft for ${rel} was made for a different base (${stale.map((s) => `${editsRoot}/${s}/${rel}`).join(", ")}). The installed source changed; run lares ui draft ${rel} again and re-apply your edits.`
        : `No draft for ${rel}. Run lares ui draft ${rel}, edit the copy, then plan.`,
    );
  }
  const text = after.bytes.toString("utf8");
  if (
    after.executable ||
    after.bytes.length > maxBytes ||
    text.includes("\0") ||
    !after.bytes.equals(Buffer.from(text)) ||
    scanText(path, text).length
  )
    throw new Error("Expected plain, non-executable UTF-8 source up to 512 KiB without secret matches.");
  checkSource(rel, before.bytes.toString("utf8"), text);
  return after;
}

function sourceEdits(
  verb: "draft" | "plan" | "apply",
  input: readonly string[],
  approval: string | null,
  vault: string,
) {
  const written: Change[] = [];
  try {
    const paths = checkPaths(input);
    if (verb === "draft") {
      const out: string[] = [];
      const drafts = paths.map((rel) => {
        const before = activeSource(vault, rel);
        const path = draftPath(before, rel);
        return { rel, before, path, existing: readImage(vault, path) };
      });
      for (const { rel, before, path, existing } of drafts) {
        if (existing) out.push(`Kept existing draft: ${path}`);
        else {
          const target = safeLocation(vault, path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, before.bytes, { flag: "wx", mode: 0o600 });
          out.push(`Created draft: ${path}`);
        }
        if (existing && !sameImage(existing, before))
          out.push(
            `The kept draft for ${rel} already contains edits. Compare it with the installed file before continuing.`,
          );
        if (staleDrafts(vault, rel).some((name) => name !== sha(before)))
          out.push(`Other drafts of ${rel} use older bases. Check for edits to carry forward before approval.`);
      }
      return { code: 0, out: [...out, "Edit the drafts, then run lares ui plan with the same paths."].join("\n") };
    }
    const changes: Change[] = [];
    const notes = readImage(vault, CUSTOM_PATH);
    let doc = notes?.bytes.toString("utf8") ?? "# Custom features\n";
    const declared = customizedPaths(doc);
    const additions: string[] = [];
    const comparisons: string[] = [];
    for (const rel of paths) {
      const path = `${sourceRoot}/${rel}`;
      const before = activeSource(vault, rel);
      const after = readDraft(vault, rel, before);
      if (!sameImage(before, after)) {
        comparisons.push(`git diff --no-index --no-ext-diff --no-textconv -- ${path} ${draftPath(before, rel)}`);
        changes.push({ path, before, after });
        if (!declared.has(path)) additions.push(path);
      }
    }
    if (additions.length) {
      const lines = additions.map((p) => `- \`${p}\`\n`).join("");
      const heading = `## ${editsHeading}\n`;
      const match = /^## Dashboard source edits\r?$/m.exec(doc);
      const at = match?.index ?? -1;
      if (at < 0) doc += `${doc.endsWith("\n") ? "" : "\n"}\n${heading}\n${lines}`;
      else {
        const start = at + (match?.[0].length ?? 0);
        const next = doc.indexOf("\n## ", start);
        const end = next < 0 ? doc.length : next + 1;
        const section = doc.slice(start, end);
        const body = section.replace(/\n*$/, "\n");
        doc = doc.slice(0, start) + body + lines + (next < 0 ? "" : "\n") + doc.slice(end);
      }
      changes.push({ path: CUSTOM_PATH, before: notes, after: textImage(doc) });
    }
    const plan = reviewPlan(
      "Dashboard source edits",
      [
        `Vault: ${vault}`,
        "Review each diff from the vault root before approving. This code runs with dashboard access after a rebuild. No automatic build or commit.",
        ...comparisons,
      ],
      changes,
    );
    if (plan.sensitive) throw new Error("Security-relevant changes are not applied by lares ui.");
    if (verb === "plan") return { code: 0, out: plan.summary };
    if (approval !== `ordinary:${plan.digest}`) throw new Error("The UI plan changed. Review it again.");
    for (const c of plan.changes) {
      if (!sameImage(readImage(vault, c.path), c.before)) throw new Error("A destination changed. Review it again.");
      putImage(vault, c.path, c.after);
      written.push(c);
    }
    return {
      code: 0,
      out: written.length
        ? "Applied. Review the diff, build and test, then commit the selected files through Git hooks."
        : "No changes.",
    };
  } catch (e) {
    for (const c of written.reverse()) {
      if (sameImage(readImage(vault, c.path), c.after)) putImage(vault, c.path, c.before);
    }
    return { code: 2, out: e instanceof Error ? e.message : usage };
  }
}
