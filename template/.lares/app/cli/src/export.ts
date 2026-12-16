/**
 * `lares export --path <vault path>... --to <new folder> [--approve <digest>]` (v0.3.0,
 * docs/operations/portability.md): a one-way, privacy-aware export of a chosen subset of the vault.
 * - Preview first: without `--approve` nothing is written. The preview lists every file to export and every file
 *   left out, with a digest of exactly that plan. The owner reviews it, then repeats the command with
 *   `--approve <digest>`; the plan is rebuilt from the vault as it is now and must match, byte for byte.
 * - Never exported: Git metadata, `.lares/` and `derived/`, `workspaces/` (reserved for data that is not part of
 *   the vault), anything under a `private`, `restricted` or `local-only` folder, agent instruction files,
 *   credential files, notes and rows marked private or not shareable, binary and oversized files.
 * - Fail closed: a symlink or special file anywhere in the selection, a file whose privacy marks cannot be read,
 *   a file the secret scan cannot read, or a secret found in what would be exported stops the export.
 * - The destination must be a new folder outside the vault. It is built beside it and renamed into place, so a
 *   failure leaves no partial export. No Git repository is created, nothing is sent, nothing can be imported back.
 * Exit codes: 0 preview shown or export written, 1 the selection is blocked by a finding, 2 usage or refusal.
 */
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  CORE_VERSION,
  parseFirstTable,
  parseMarkdown,
  readCsvTable,
  SECRET_RULES,
  type SecretRule,
  scanText,
  toVaultPath,
  withheld,
} from "@lares/core";
import { type CommandResult, isVault } from "./doctor.ts";
import { printable, Refusal, readRegular, unsafeName, within } from "./scan.ts";

export const EXPORT_USAGE = `Usage: lares export --path <vault path> [--path <vault path>]... --to <new folder> [--approve <digest>]
Exports a chosen subset of the vault to a new folder outside it. Without --approve it only previews: it lists what
would be exported and what is left out, with a digest. Review the list, then repeat the command with --approve.
Never exported: Git metadata, .lares/, derived/, workspaces/, private, restricted and local-only folders, agent
instruction files, credential files, notes marked private or not shareable, binary and oversized files.
Symlinks and secrets stop the export. Nothing is sent anywhere and nothing can be imported back.`;

/** Name of the manifest written at the root of an export. */
export const EXPORT_MANIFEST = "LARES-EXPORT-MANIFEST.json";
export const EXPORT_FILE_LIMIT = 1024 * 1024;
const MAX_PATHS = 50;
const MAX_FILES = 2000;
const MAX_TOTAL = 16 * 1024 * 1024;
const MAX_ENTRIES = 20000;
const MAX_DEPTH = 32;

/** Why a file is left out. The codes are stable: the manifest counts them. */
export const EXCLUSIONS = {
  "git-metadata": "Git metadata",
  framework: "framework, derived or installed files",
  workspaces: "workspaces/ is reserved for data that is not part of the vault",
  "privacy-folder": "in a private, restricted or local-only folder",
  "agent-instructions": "an agent instruction file",
  "credential-file": "a credential or key file",
  "os-metadata": "operating system metadata",
  "reserved-name": "the name of the export manifest",
  "marked-private": "marked private or not shareable (private, audience or processing)",
  "privacy-unreadable": "its privacy marks cannot be read",
  "not-text": "binary or not UTF-8 text, so it cannot be scanned for secrets",
  "too-large": `over ${EXPORT_FILE_LIMIT / 1024 / 1024} MiB`,
} as const;
export type Exclusion = keyof typeof EXCLUSIONS;

export interface ExportArgs {
  readonly paths: readonly string[];
  readonly to: string;
  readonly approve?: string;
}

function parseArgs(args: readonly string[]): ExportArgs | string {
  const paths: string[] = [];
  let to: string | undefined;
  let approve: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i] ?? "";
    const value = args[++i];
    if (!["--path", "--to", "--approve"].includes(flag)) return `Unknown option: ${printable(flag)}`;
    if (value === undefined || value === "" || value.startsWith("--")) return `${flag} needs a value`;
    if (flag === "--path") paths.push(value);
    else if (flag === "--to" && to === undefined) to = value;
    else if (flag === "--approve" && approve === undefined) approve = value;
    else return `${flag} can be given only once`;
  }
  if (paths.length === 0 || paths.length > MAX_PATHS) return `Give between 1 and ${MAX_PATHS} --path values`;
  if (to === undefined) return "--to <new folder> is required";
  if (approve !== undefined && !/^[a-f0-9]{64}$/.test(approve)) return "--approve takes the 64-character digest";
  return { paths, to, ...(approve !== undefined ? { approve } : {}) };
}

// ---- what is never exported ----------------------------------------------------------------

const GIT_FILES = new Set([".gitignore", ".gitattributes", ".gitmodules", ".gitkeep"]);
const OS_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);
const CREDENTIAL_FILE =
  /^(?:\.env(?:\..*)?|\.netrc|\.pgpass|id_(?:rsa|dsa|ecdsa|ed25519)|.*\.(?:pem|key|p12|pfx|kdbx|keystore|jks))$/i;
const PRIVACY_FOLDER = /^(?:private|restricted|local-only)$/i;

/** The reason a vault path is never exported, from its name alone, or null. Segments are compared ignoring case. */
export function pathExclusion(path: string): Exclusion | null {
  const segments = path.split("/");
  const lower = segments.map((s) => s.toLowerCase());
  if (lower[0] === "workspaces") return "workspaces";
  if (lower.some((s) => s === ".git") || GIT_FILES.has(lower.at(-1) ?? "")) return "git-metadata";
  if (lower[0] === ".lares" || lower[0] === "derived" || lower.includes("node_modules")) return "framework";
  if (segments.slice(0, -1).some((s) => PRIVACY_FOLDER.test(s)) || PRIVACY_FOLDER.test(segments.at(-1) ?? ""))
    return "privacy-folder";
  const name = segments.at(-1) ?? "";
  if (/^(?:AGENTS|CLAUDE)\.md$/i.test(name)) return "agent-instructions";
  if (CREDENTIAL_FILE.test(name)) return "credential-file";
  if (OS_FILES.has(lower.at(-1) ?? "")) return "os-metadata";
  if (path === EXPORT_MANIFEST) return "reserved-name";
  return null;
}

const PRIVACY_COLUMNS = new Set(["private", "audience", "processing"]);
const hasPrivacyColumn = (cells: readonly string[]) =>
  cells.some((cell) => PRIVACY_COLUMNS.has(cell.trim().toLowerCase()));

/** A privacy exclusion from what the file says about itself, or null. */
function contentExclusion(path: string, text: string): Exclusion | null {
  const lower = path.toLowerCase();
  const vaultPath = toVaultPath(path);
  if (!vaultPath.ok) return "privacy-unreadable";
  if (lower.endsWith(".md")) {
    const { frontmatter, body, issues } = parseMarkdown(vaultPath.path, text);
    // Frontmatter that cannot be read may hold a privacy mark: leave the note out.
    if (issues.length > 0) return "privacy-unreadable";
    if (withheld(Object.entries(frontmatter ?? {}))) return "marked-private";
    // A table with privacy columns: a withheld row withholds the note, and so does any table the rule does not cover.
    const lines = body.split("\n");
    const headers = lines.filter(
      (line, i) =>
        line.includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("|"),
    );
    const marked = headers.filter((line) => hasPrivacyColumn(line.split("|")));
    if (marked.length > 0) {
      const { table } = parseFirstTable(vaultPath.path, body);
      if (marked.length > 1 || table === null || !hasPrivacyColumn(table.headers)) return "privacy-unreadable";
      if (table.rows.some((row) => withheld(Object.entries(row.cells)))) return "marked-private";
    }
  } else if (lower.endsWith(".csv")) {
    const { table } = readCsvTable(vaultPath.path, text);
    if (table === null)
      return /private|audience|processing/i.test(text.split("\n", 1)[0] ?? "") ? "privacy-unreadable" : null;
    if (!hasPrivacyColumn(table.header)) return null;
    if (table.rows.some((row) => withheld(Object.entries(row.values)))) return "marked-private";
  }
  return null;
}

// ---- the plan ------------------------------------------------------------------------------

interface PlannedFile {
  readonly path: string;
  readonly bytes: Buffer;
  readonly sha256: string;
}

export interface ExportPlan {
  readonly destination: string;
  readonly files: readonly PlannedFile[];
  readonly excluded: readonly { readonly path: string; readonly reason: Exclusion }[];
  readonly findings: readonly { readonly path: string; readonly line: number; readonly rule: SecretRule }[];
  readonly digest: string;
}

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

interface Walk {
  readonly candidates: Map<string, string>;
  readonly excluded: { path: string; reason: Exclusion }[];
  entries: number;
}

function collect(vault: string, path: string, depth: number, walk: Walk): void {
  if (++walk.entries > MAX_ENTRIES) throw new Refusal(`The selection has more than ${MAX_ENTRIES} entries.`);
  if (depth > MAX_DEPTH) throw new Refusal(`${printable(path)}: folders nested deeper than ${MAX_DEPTH} levels.`);
  const abs = join(vault, ...path.split("/"));
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(abs);
  } catch {
    throw new Refusal(`${printable(path)}: not found.`);
  }
  if (stat.isSymbolicLink())
    throw new Refusal(`${printable(path)}: a symlink. Symlinks are never followed or exported.`);
  const reason = pathExclusion(path);
  if (stat.isDirectory()) {
    if (reason !== null) {
      walk.excluded.push({ path: `${path}/`, reason });
      return;
    }
    let names: string[];
    try {
      names = readdirSync(abs, { encoding: "utf8" }).sort();
    } catch {
      throw new Refusal(`${printable(path)}: cannot list this folder.`);
    }
    for (const name of names) {
      if (unsafeName(name))
        throw new Refusal(`${printable(`${path}/${name}`)}: a name with control characters or a backslash.`);
      collect(vault, `${path}/${name}`, depth + 1, walk);
    }
    return;
  }
  if (!stat.isFile()) throw new Refusal(`${printable(path)}: not a regular file.`);
  if (reason !== null) walk.excluded.push({ path, reason });
  else walk.candidates.set(path, abs);
}

/** A selection: a vault-relative path that is not reached through a link and is not itself excluded. */
function checkSelection(vault: string, raw: string): string {
  if (raw.includes("\\")) throw new Refusal(`${printable(raw)}: use / between folders, relative to the vault root.`);
  const parsed = toVaultPath(raw);
  if (!parsed.ok)
    throw new Refusal(
      `${printable(raw)}: ${parsed.reason === "path is empty" ? "name a folder or file, not the vault root" : "must be a path inside the vault"}.`,
    );
  const path: string = parsed.path;
  if (path.split("/").some(unsafeName)) throw new Refusal(`${printable(raw)}: a name with control characters.`);
  let current = vault;
  for (const part of path.split("/")) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink())
        throw new Refusal(`${printable(raw)}: passes through a symlink. Symlinks are never followed or exported.`);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw new Refusal(`${printable(raw)}: not found.`);
    }
  }
  const reason = pathExclusion(path);
  if (reason !== null) throw new Refusal(`${printable(raw)}: never exported (${EXCLUSIONS[reason]}).`);
  return path;
}

/** The destination: a new folder in an existing folder, outside the vault. */
function checkDestination(vault: string, to: string, cwd: string): string {
  const abs = resolve(cwd, to);
  let parent: string;
  try {
    parent = realpathSync(dirname(abs));
    if (!statSync(parent).isDirectory()) throw new Error("not a folder");
  } catch {
    throw new Refusal("The folder to export into must be created inside an existing folder.");
  }
  const destination = join(parent, basename(abs));
  if (within(destination, vault)) throw new Refusal("The export folder must be outside the vault.");
  if (within(vault, destination)) throw new Refusal("The export folder must not contain the vault.");
  try {
    lstatSync(destination);
    throw new Refusal("The export folder already exists. Choose a new folder: an export never overwrites.");
  } catch (error) {
    if (error instanceof Refusal) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Refusal("Cannot check the export folder.");
  }
  return destination;
}

export function buildPlan(vault: string, selections: readonly string[], destination: string): ExportPlan {
  const walk: Walk = { candidates: new Map(), excluded: [], entries: 0 };
  for (const path of new Set(selections)) collect(vault, path, 0, walk);
  const files: PlannedFile[] = [];
  const excluded = [...walk.excluded];
  const findings: ExportPlan["findings"][number][] = [];
  let total = 0;
  for (const [path, abs] of [...walk.candidates].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const bytes = readRegular(abs, printable(path), EXPORT_FILE_LIMIT);
    if (bytes === null) {
      excluded.push({ path, reason: "too-large" });
      continue;
    }
    let text: string;
    try {
      if (bytes.includes(0)) throw new Error("binary");
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      excluded.push({ path, reason: "not-text" });
      continue;
    }
    const reason = contentExclusion(path, text);
    if (reason !== null) {
      excluded.push({ path, reason });
      continue;
    }
    // Every rule, on the content and on the file's own name.
    for (const hit of [
      ...scanText("export.txt", text),
      ...scanText("export.txt", path).map((h) => ({ ...h, line: 0 })),
    ])
      findings.push({ path, line: hit.line, rule: hit.rule });
    total += bytes.length;
    if (files.length + 1 > MAX_FILES || total > MAX_TOTAL)
      throw new Refusal(`The export is over ${MAX_FILES} files or ${MAX_TOTAL / 1024 / 1024} MiB. Select less.`);
    files.push({ path, bytes, sha256: sha256(bytes) });
  }
  excluded.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const digest = sha256(
    JSON.stringify({
      format: "lares-export-plan/1",
      to: destination,
      files: files.map((f) => [f.path, f.sha256, f.bytes.length]),
      excluded: excluded.map((e) => [e.path, e.reason]),
    }),
  );
  return { destination, files, excluded, findings, digest };
}

/** The manifest written into the export. No vault name, no absolute path, no clock: the same plan gives the same bytes. */
export function manifestText(plan: ExportPlan): string {
  const counts: Record<string, number> = {};
  for (const { reason } of plan.excluded) counts[reason] = (counts[reason] ?? 0) + 1;
  return `${JSON.stringify(
    {
      format: "lares-export/1",
      direction: "export-only",
      generator: `lares ${CORE_VERSION}`,
      note: "Local one-way export without Git history. Review content and audience before sharing. Automated checks cannot guarantee privacy.",
      approvedDigest: plan.digest,
      files: plan.files.map((f) => ({ path: f.path, bytes: f.bytes.length, sha256: f.sha256 })),
      excluded: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1))),
    },
    null,
    2,
  )}\n`;
}

function writeExport(plan: ExportPlan): void {
  const temp = mkdtempSync(join(dirname(plan.destination), ".lares-export-"));
  try {
    for (const file of plan.files) {
      const target = join(temp, ...file.path.split("/"));
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, file.bytes, { flag: "wx", mode: 0o600 });
    }
    writeFileSync(join(temp, EXPORT_MANIFEST), manifestText(plan), { flag: "wx", mode: 0o600 });
    try {
      lstatSync(plan.destination);
      throw new Refusal("The export folder appeared while writing. Nothing was exported.");
    } catch (error) {
      if (error instanceof Refusal) throw error;
    }
    renameSync(temp, plan.destination);
  } catch (error) {
    // The temporary folder was created by this command a moment ago; nothing else is touched.
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`);

function previewText(plan: ExportPlan, args: ExportArgs): string {
  const total = plan.files.reduce((sum, f) => sum + f.bytes.length, 0);
  const lines = [
    "Export preview. Nothing has been written.",
    `  to: ${printable(plan.destination)}`,
    `  ${plan.files.length} files (${size(total)}) to export, ${plan.excluded.length} left out`,
    "",
    "To export:",
    ...(plan.files.length > 0
      ? plan.files.map((f) => `  ${printable(f.path)}  ${size(f.bytes.length)}  sha256 ${f.sha256.slice(0, 12)}`)
      : ["  (nothing)"]),
  ];
  if (plan.excluded.length > 0) {
    lines.push("", "Left out:");
    for (const { path, reason } of plan.excluded) lines.push(`  ${printable(path)}  (${EXCLUSIONS[reason]})`);
  }
  const command = [
    "lares export",
    ...args.paths.flatMap((p) => ["--path", quote(p)]),
    "--to",
    quote(args.to),
    "--approve",
    plan.digest,
  ].join(" ");
  lines.push(
    "",
    `Export digest: ${plan.digest}`,
    "Review every path above. If it is right, run:",
    `  ${command}`,
    "The digest covers this exact list and content; if anything changes, run the preview again.",
  );
  return lines.join("\n");
}

export async function exportCommand(
  args: readonly string[],
  vault: string,
  cwd: string = process.cwd(),
): Promise<CommandResult> {
  if (args.includes("--help")) return { code: 0, out: EXPORT_USAGE };
  const parsed = parseArgs(args);
  if (typeof parsed === "string") return { code: 2, out: `${parsed}\n\n${EXPORT_USAGE}` };
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${printable(vault)}` };
  try {
    const root = realpathSync(vault);
    const selections = parsed.paths.map((path) => checkSelection(root, path));
    const destination = checkDestination(root, parsed.to, cwd);
    const plan = buildPlan(root, selections, destination);
    if (plan.findings.length > 0) {
      return {
        code: 1,
        out: [
          "Export blocked: the files below match secret rules. No digest was issued and nothing was written.",
          ...plan.findings.map(
            (f) =>
              `  ${printable(f.path)}${f.line > 0 ? `:${f.line}` : " (file name)"}  ${f.rule}: ${SECRET_RULES[f.rule]}`,
          ),
          "Values are never printed. Reword each as a reference, or leave the file out of --path, then preview again.",
        ].join("\n"),
      };
    }
    if (parsed.approve === undefined) return { code: 0, out: previewText(plan, parsed) };
    if (parsed.approve !== plan.digest)
      return {
        code: 2,
        out: "The reviewed export no longer matches the vault. Nothing was written. Run the preview again.",
      };
    writeExport(plan);
    return {
      code: 0,
      out: [
        `Exported ${plan.files.length} files to ${printable(plan.destination)}, with ${EXPORT_MANIFEST}.`,
        "Nothing was sent anywhere. Look through the folder yourself before you share it.",
      ].join("\n"),
    };
  } catch (error) {
    // OS errors can quote absolute paths or private file names.
    return { code: 2, out: error instanceof Refusal ? error.message : "Could not read or write the export safely." };
  }
}
