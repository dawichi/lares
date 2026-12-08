/**
 * Links between vault pages (spec/ui.md, Markdown text): a relative Markdown link opens inside the dashboard when
 * the target is something it shows (an area, a note, a registry or dataset). Anything else stays plain text, and
 * no raw path is ever shown. Pure, so it is unit-tested (test/vault-links.test.ts).
 */
import { href } from "../router.ts";

export interface LinkTargets {
  /** Every Markdown file the dashboard read. */
  readonly notes: ReadonlySet<string>;
  /** Table file path → its Raw data page. */
  readonly tables: ReadonlyMap<string, { readonly kind: "registry" | "dataset"; readonly name: string }>;
}

const STATUS = /^areas\/([^/]+)\/status\.md$/;

/** Joins a relative target to the folder of `from`, resolving `.` and `..`; null when it leaves the vault. */
export function joinVaultPath(from: string, target: string): string | null {
  const parts = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of target.replace(/^\/+/, "").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

/** The dashboard address for a link in the note at `from`, or null when it should stay plain text. */
export function resolveLink(from: string, target: string, targets: LinkTargets): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) return null;
  let clean = target.split("#")[0]?.split("?")[0] ?? "";
  try {
    clean = decodeURIComponent(clean);
  } catch {
    return null;
  }
  const path = joinVaultPath(from, clean);
  if (path === null || path === "") return null;
  const area = STATUS.exec(path)?.[1];
  if (area !== undefined && targets.notes.has(path)) return href({ view: "areas", area });
  if (path.endsWith(".md") && targets.notes.has(path)) return href({ view: "note", path });
  const table = targets.tables.get(path);
  if (table !== undefined) return href({ view: "data", kind: table.kind, name: table.name });
  return null;
}

/** Folder slugs as words: `finance-ledger` → `Finance ledger`. */
export function humanize(slug: string): string {
  const words = slug.replace(/\.md$/, "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The first `# Heading` of a Markdown body, if it is the first block. */
export function leadingTitle(body: string): string | null {
  const first = body.split("\n").find((line) => line.trim() !== "");
  const match = first === undefined ? null : /^#\s+(.+?)\s*#*\s*$/.exec(first);
  return match?.[1] ?? null;
}

/** The body without its leading `# Heading` (the page shows it as the title). */
export function withoutLeadingTitle(body: string): string {
  const lines = body.split("\n");
  const index = lines.findIndex((line) => line.trim() !== "");
  if (index < 0 || !/^#\s+/.test(lines[index] ?? "")) return body;
  return lines.slice(index + 1).join("\n");
}
