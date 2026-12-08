import { Buffer } from "node:buffer";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isInstalledOrBuilt, isLockable } from "@lares/core";
import type { CommandResult } from "./doctor.ts";
import { putImage, readImage, safeLocation } from "./evolution-files.ts";
import { personalTerms, proposalFindings } from "./proposal-privacy.ts";
import { externalTemp, type FileImage, isolatedGit, ReleaseCache, safePath } from "./release.ts";
import { checkedBase, loadLock, loadManifest } from "./upgrade.ts";

export const PROPOSE_USAGE = `Usage: lares propose plan|write --path <framework path> ... [--vault <vault>]
                          [--source <local release checkout>] [--draft <folder under .lares/state>]
       Repeat the selection with write --approve <digest> after reviewing the full patch and issue text.`;

const TEXT = /\.(?:json|ya?ml|md|ts|tsx|js|jsx|rs|toml|css|html|sh|cmd)$/i;
const LIMIT = 512 * 1024;

export interface ProposalOptions {
  readonly vault: string;
  readonly paths: readonly string[];
  readonly source?: string;
  readonly draft?: string;
  readonly digest?: string;
  readonly write: boolean;
}

export function parseProposal(args: readonly string[], cwd: string): ProposalOptions {
  const sub = args[0];
  const options = new Map<string, string>();
  const paths: string[] = [];
  if (sub !== "plan" && sub !== "write") throw new Error(PROPOSE_USAGE);
  for (let i = 1; i < args.length; i++) {
    const flag = args[i] ?? "";
    const value = args[++i];
    if (
      !["--vault", "--source", "--draft", "--path", "--approve"].includes(flag) ||
      value === undefined ||
      value.startsWith("--")
    )
      throw new Error(PROPOSE_USAGE);
    if (flag === "--path") paths.push(value);
    else if (options.has(flag)) throw new Error(PROPOSE_USAGE);
    else options.set(flag, value);
  }
  const digest = options.get("--approve");
  const source = options.get("--source");
  const draft = options.get("--draft");
  if (
    paths.length === 0 ||
    paths.length > 50 ||
    (sub === "write" && !/^[a-f0-9]{64}$/.test(digest ?? "")) ||
    (sub === "plan" && digest !== undefined)
  )
    throw new Error(PROPOSE_USAGE);
  return {
    write: sub === "write",
    vault: options.get("--vault") ?? cwd,
    paths,
    ...(digest !== undefined ? { digest } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(draft !== undefined ? { draft } : {}),
  };
}

/** Map installed module files back to repository structure. Other structures belong to the template. */
function upstreamPath(path: string, modules: ReadonlySet<string>): string {
  safePath(path);
  if (!isLockable(path) || isInstalledOrBuilt(path) || !TEXT.test(path))
    throw new Error("Choose plain-text framework files. Local state, content and build output are excluded.");
  const module = /^\.lares\/modules\/([a-z0-9-]+)\/(.+)$/.exec(path);
  if (module) {
    const [, name, file = ""] = module;
    if (
      modules.has(name as string) &&
      /^(?:module\.yaml|README\.md|AGENTS\.md|schemas\/(?:types|registries|datasets)\/[a-z0-9.-]+\.json|skills\/[a-z0-9-]+\/[a-z0-9.-]+\.md|importers\/[a-z0-9-]+\.mapping\.yaml)$/.test(
        file,
      )
    )
      return `modules/${name}/${file}`;
    throw new Error("A module selection must contain supported structural files.");
  }
  const schema =
    /^\.lares\/schemas\/(datasets|types|registries)\/([a-z0-9-]+)\.([a-z0-9-]+\.(?:schema|resource)\.json)$/.exec(path);
  if (schema) {
    const [, kind, name, file] = schema;
    if (!modules.has(name as string)) throw new Error("The selected module schema has no installed module.");
    return `modules/${name}/schemas/${kind}/${file}`;
  }
  const skill = /^\.lares\/skills\/([^/]+)\/(.+)$/.exec(path);
  if (skill) {
    const [, name = "", file] = skill;
    const owner = [...modules].sort((a, b) => b.length - a.length).find((m) => name.startsWith(`${m}-`));
    if (owner !== undefined) return `modules/${owner}/skills/${name.slice(owner.length + 1)}/${file}`;
  }
  if (/^\.lares\/(?:schemas|skills|views)\//.test(path) || /^\.lares\/app\/(?:core|cli|desktop)\//.test(path))
    return `template/${path}`;
  throw new Error("Choose an eligible schema, view, skill, module file or app source file.");
}

function asText(file: FileImage | null): string {
  if (file === null) return "";
  const text = file.bytes.toString("utf8");
  if (
    file.bytes.length > LIMIT ||
    !Buffer.from(text).equals(file.bytes) ||
    /[\p{Cc}\p{Cf}]/gu.test(text.replace(/[\t\r\n]/g, ""))
  )
    throw new Error("The selection contains a binary, oversized or non-displayable text file.");
  return text;
}

function patchIn(
  scratch: string,
  selections: readonly { path: string; before: FileImage | null; after: FileImage | null }[],
): string {
  const git = (...args: string[]) => {
    const result = isolatedGit(scratch, args);
    if (result.exitCode !== 0) throw new Error("Could not assemble the draft patch.");
    return result.stdout.toString();
  };
  git("init", "--template=");
  for (const file of selections) if (file.before !== null) putImage(scratch, file.path, file.before);
  git("add", "--force", "--all");
  const before = git("write-tree").trim();
  for (const file of selections) putImage(scratch, file.path, file.after);
  git("add", "--force", "--all");
  const after = git("write-tree").trim();
  return git(
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    before,
    after,
  );
}

function saveProposal(vault: string, digest: string, patch: string, issue: string) {
  const root = isolatedGit(vault, ["rev-parse", "--show-toplevel"]);
  if (
    root.exitCode !== 0 ||
    realpathSync(root.stdout.toString().trim()) !== vault ||
    isolatedGit(vault, ["check-ignore", "--no-index", "--quiet", ".lares/state/proposals/check.md"]).exitCode !== 0
  )
    throw new Error("The proposal output directory must be Git-ignored in this vault.");
  const state = safeLocation(vault, ".lares/state/proposals");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  if (!lstatSync(state).isDirectory()) throw new Error("Unsafe proposal directory.");
  const output = join(state, digest);
  try {
    const savedPatch = readImage(vault, `.lares/state/proposals/${digest}/change.patch`);
    const savedIssue = readImage(vault, `.lares/state/proposals/${digest}/issue.md`);
    if (savedPatch?.bytes.toString("utf8") === patch && savedIssue?.bytes.toString("utf8") === issue) return;
    if (savedPatch !== null || savedIssue !== null)
      throw new Error("A different draft already exists at the reviewed digest.");
    const pending = mkdtempSync(join(state, ".draft-"));
    try {
      writeFileSync(join(pending, "change.patch"), patch, { mode: 0o600, flag: "wx" });
      writeFileSync(join(pending, "issue.md"), issue, { mode: 0o600, flag: "wx" });
      renameSync(pending, output);
    } catch (error) {
      rmSync(pending, { recursive: true, force: true });
      throw error;
    }
  } catch {
    throw new Error("Could not save the reviewed proposal. Check the local proposal folder.");
  }
}

export function propose(options: ProposalOptions): CommandResult {
  let scratch: string | undefined;
  let cache: ReleaseCache | undefined;
  try {
    const vault = realpathSync(resolve(options.vault));
    const lock = loadLock(vault);
    const manifest = loadManifest(vault);
    const terms = personalTerms(vault);
    const modules = new Set(manifest.entries.map((entry) => entry.name));
    const paths = [...new Set(options.paths)].sort();
    const selections = paths.map((path, i) => {
      const label = `Selection ${i + 1}`;
      const target = upstreamPath(path, modules);
      const findings = proposalFindings(`${path}\n${target}`, terms, label);
      if (findings.length > 0) throw new Error(findings.join("\n"));
      return { path, target, label };
    });
    if (new Set(selections.map(({ target }) => target.toLowerCase())).size !== selections.length)
      throw new Error("Multiple selections map to the same upstream path.");
    const draft = options.draft;
    if (draft !== undefined && (!/^\.lares\/state\/[a-z0-9-]+$/i.test(draft) || draft === ".lares/state/proposals"))
      throw new Error("Use a named draft directory directly under .lares/state.");
    const files = selections.map(({ path, target, label }) => {
      let after: FileImage | null;
      try {
        after = readImage(vault, draft === undefined ? path : `${draft}/${path}`);
      } catch {
        throw new Error(`${label}: cannot safely read a regular file.`);
      }
      if (after === null && (draft !== undefined || !lock.files.has(path)))
        throw new Error(`${label}: no file to propose.`);
      const hits = proposalFindings(asText(after), terms, label);
      if (hits.length > 0) throw new Error(hits.join("\n"));
      return { path, target, after };
    });
    let base: ReadonlyMap<string, FileImage> = new Map();
    if (files.some((item) => lock.files.has(item.path))) {
      cache = new ReleaseCache(vault);
      const source = options.source === undefined ? lock.upstream.repository : realpathSync(resolve(options.source));
      base = checkedBase(cache, source, options.source !== undefined, lock, manifest.upstream);
    }
    scratch = mkdtempSync(join(externalTemp(vault), "lares-proposal-"));
    const patch = patchIn(
      scratch,
      files.map(({ path, target, after }) => ({
        path: target,
        before: base.get(path) ?? null,
        after,
      })),
    );
    if (patch === "") throw new Error("The selections produce no change against the pinned upstream release.");
    const issueDescription = draft === undefined ? "" : asText(readImage(vault, `${draft}/issue.md`)).trim();
    const issue = [
      "# Lares structural change",
      "",
      `Base release: ${lock.upstream.tag}`,
      "",
      "## Files for review",
      "",
      ...files.map(({ target }) => `- \`${target}\``),
      "",
      "## Description",
      "",
      issueDescription || "Describe the behavior and how to verify it using fictional examples.",
      "",
    ].join("\n");
    const finalHits = [...proposalFindings(patch, terms, "Patch"), ...proposalFindings(issue, terms, "Issue text")];
    if (finalHits.length > 0) throw new Error(finalHits.join("\n"));
    const digest = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([lock.upstream.commit, patch, issue]))
      .digest("hex");
    if (options.write && digest !== options.digest)
      throw new Error("The reviewed proposal changed. Run propose plan again.");
    if (options.write) {
      saveProposal(vault, digest, patch, issue);
      return { code: 0, out: `Saved the reviewed patch and issue text under .lares/state/proposals/${digest}/.` };
    }
    return { code: 0, out: `${issue}\n${patch}\nProposal digest: ${digest}` };
  } catch (error) {
    // OS errors may include absolute paths or private filenames.
    const message =
      error instanceof Error && !("code" in error) ? error.message : "Could not read the proposal inputs safely.";
    return { code: 2, out: `Proposal stopped. ${message}` };
  } finally {
    cache?.close();
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
}
