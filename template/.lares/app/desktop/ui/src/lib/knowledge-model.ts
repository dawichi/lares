/**
 * What the Knowledge and Daily pages show from core's context index (`contextEntries`, the same entries `lares
 * context` reads): readable snippets without Markdown syntax, folders, and search hits with their physical line.
 * Eligibility (no raw sources, no private notes) is core's rule and is not widened here. Pure
 * (test/knowledge-model.test.ts).
 */
import { type ContextEntry, findContext } from "@lares/core";

export type KindFilter = "all" | "notes" | "records";

export interface Hit {
  readonly key: string;
  readonly kind: ContextEntry["kind"];
  readonly title: string;
  readonly excerpt: string;
  readonly path: string;
  readonly line: number;
}

const SNIPPET = 180;

/** One line of Markdown as plain reading text. Lines that are only syntax (rules, fences) become empty. */
export function stripMarkdown(line: string): string {
  let text = line.replace(/<!--.*?-->/g, "").trim();
  if (/^(```|~~~)/.test(text) || /^[-*_=]{3,}$/.test(text) || /^\|?[\s:|-]*-{3,}[\s:|-]*$/.test(text)) return "";
  text = text
    .replace(/^(>\s*)+/, "")
    .replace(/^\[![A-Za-z]+\][+-]?\s*/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^([-*+]|\d{1,9}[.)])\s+/, "")
    .replace(/^\[[ xX]\]\s+/, "");
  if (text.startsWith("|")) {
    text = text
      .split("|")
      .map((cell) => cell.trim())
      .filter((cell) => cell !== "")
      .join(" · ");
  }
  return text
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]*)>/g, "$1")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)(.*?\S)\1/g, "$2")
    .replace(/\*(?=\S)([^*]*[^\s*])\*/g, "$1")
    .replace(/(^|[^\p{L}\p{N}])_(?=\S)([^_]*[^\s_])_(?![\p{L}\p{N}])/gu, "$1$2")
    .trim();
}

/** A note body as readable lines, one per source line, so line numbers still match. */
function readableLines(text: string): string[] {
  return text
    .replace(/<!--[\s\S]*?(-->|$)/g, (comment) => comment.replace(/[^\n]/g, ""))
    .split(/\r?\n/)
    .map((line) => (/^\s*#{1,6}\s/.test(line) ? "" : stripMarkdown(line)));
}

export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function searchTerms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** At most `SNIPPET` characters, starting a little before the first search word. */
function clip(line: string, terms: readonly string[]): string {
  const folded = fold(line);
  const found = terms.map((t) => folded.indexOf(t)).filter((i) => i >= 0);
  const start = found.length === 0 ? 0 : Math.max(0, Math.min(...found) - 50);
  const end = start + SNIPPET;
  return `${start > 0 ? "…" : ""}${line.slice(start, end).trim()}${line.length > end ? "…" : ""}`;
}

/** The first line of body text, skipping headings and lines that are only Markdown syntax. */
export function firstLine(text: string): string {
  return clip(readableLines(text).find((line) => line !== "") ?? "", []);
}

export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function inFolder(path: string, folder: string): boolean {
  return folder === "" || path.startsWith(`${folder}/`);
}

/** The top two folder levels that hold entries, with how many each holds. */
export function folderOptions(entries: readonly ContextEntry[]): { folder: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const parts = entry.path.split("/").slice(0, -1);
    for (let depth = 1; depth <= Math.min(2, parts.length); depth++) {
      const folder = parts.slice(0, depth).join("/");
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return [...counts].map(([folder, count]) => ({ folder, count })).sort((a, b) => (a.folder < b.folder ? -1 : 1));
}

export function ofKind(entries: readonly ContextEntry[], kind: KindFilter): ContextEntry[] {
  return entries.filter((e) => kind === "all" || (e.kind === "note") === (kind === "notes"));
}

/** Notes for browsing: the knowledge folder first, then by folder and title. */
export function browseNotes(entries: readonly ContextEntry[]): Hit[] {
  const rank = (path: string) => (path.startsWith("knowledge/") ? 0 : 1);
  return entries
    .filter((e) => e.kind === "note")
    .map((e) => ({
      key: e.path,
      kind: e.kind,
      title: stripMarkdown(e.title) || e.title,
      excerpt: firstLine(e.text),
      path: e.path,
      line: e.line,
    }))
    .sort(
      (a, b) =>
        rank(a.path) - rank(b.path) ||
        folderOf(a.path).localeCompare(folderOf(b.path), "en") ||
        a.title.localeCompare(b.title, "en"),
    );
}

/**
 * Core's search in core's order, with plain-text excerpts. Like core's hits, `line` and `excerpt` are worked out
 * only when read, so a long result list costs only what is shown.
 */
export function searchHits(entries: readonly ContextEntry[], query: string): Hit[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  // A table cell may hold line breaks; a record is one row, so it is searched (and cited) as one line. Other
  // entries are passed on as they are: core indexes each entry object once.
  const flat = entries.map((e) =>
    e.kind === "note" || !e.text.includes("\n") ? e : { ...e, text: e.text.replace(/\r?\n/g, " ") },
  );
  const notes = new Map(flat.filter((e) => e.kind === "note").map((e) => [e.path as string, e]));
  return findContext(flat, query).map((hit) => {
    let excerpt: string | undefined;
    const read = () => {
      const entry = notes.get(hit.path);
      const line = entry === undefined ? "" : (readableLines(entry.text)[hit.line - entry.line] ?? "");
      // The whole line reads best; core's excerpt covers frontmatter, headings, records and other names.
      if (line !== "" && (line.length <= SNIPPET || terms.some((t) => fold(line).includes(t))))
        return clip(line, terms);
      return stripMarkdown(hit.excerpt);
    };
    return {
      kind: hit.kind,
      title: stripMarkdown(hit.title) || hit.title,
      path: hit.path,
      get key() {
        return `${hit.path}:${hit.line}`;
      },
      get line() {
        return hit.line;
      },
      get excerpt() {
        excerpt ??= read();
        return excerpt;
      },
    };
  });
}
