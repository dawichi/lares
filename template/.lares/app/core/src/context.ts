/**
 * A disposable local index. The command line and the dashboard search the same records.
 *
 * Search is a lookup over what the vault says, not a judgment about what is true now: results are ranked by
 * how well they match, never by date, and every hit cites the file and line to read. Two small nudges keep the
 * current state ahead of the dated past on a tie: an area's `status.md` gains 2 points and its `history.md` gives
 * up 6 unless the query names history (v0.5.3). They only reorder; no hit is dropped, and a clearly better match in history still comes first.
 */
import { parseMarkdown } from "./frontmatter.ts";
import { parseFirstTable } from "./registry-table.ts";
import { type DatasetRecord, isContentFile, type VaultSnapshot } from "./snapshot.ts";
import { normalizeText } from "./text.ts";
import type { VaultPath } from "./vault-path.ts";

type FieldKind = "alias" | "summary" | "tag";

/** A searchable frontmatter line of a note, at its physical line. */
interface Field {
  readonly kind: FieldKind;
  readonly line: number;
  readonly text: string;
}

export interface Entry {
  readonly kind: "note" | "registry" | "dataset";
  readonly title: string;
  readonly path: VaultPath;
  /** Physical line where `text` starts. */
  readonly line: number;
  readonly text: string;
  readonly fields?: readonly Field[];
  /** Groups of names the vault declares to mean the same thing. */
  readonly aliases?: readonly (readonly string[])[];
  /** The record's own ID, so that its row ranks above rows that only mention it. */
  readonly id?: string;
}

const HIDDEN_PATH = /(^|\/)(private|restricted|local-only)(\/|$)|(^|\/)(AGENTS|CLAUDE)\.md$/i;
const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const TITLE_LIMIT = 160;

/** Whether context, search and typed-note views may read this path (no private, restricted or local-only folders). */
export const visiblePath = (path: VaultPath): boolean => isContentFile(path) && !HIDDEN_PATH.test(path);

const PUBLIC_PRIVATE_VALUES: readonly unknown[] = [false, "false", "no", "", null, undefined];

/** Frontmatter keys and row columns that keep a record out of search. Unknown values count as restricted. */
export function withheld(record: Iterable<readonly [string, unknown]>): boolean {
  for (const [name, raw] of record) {
    const value = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
    const key = name.trim().toLowerCase();
    if (key === "private" && !PUBLIC_PRIVATE_VALUES.includes(value)) return true;
    if (key === "audience" && value !== undefined && value !== "shareable") return true;
    if (key === "processing" && value !== undefined && value !== "standard") return true;
  }
  return false;
}

/** One line of text with no control or invisible formatting characters (joiners are kept). */
function clean(text: string): string {
  return text
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .replace(/(?![\u200c\u200d])\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function strings(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]/) : [];
  return list
    .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
    .map((v) => clean(String(v)))
    .filter(Boolean);
}

const FRONTMATTER_FIELDS: ReadonlyMap<string, FieldKind> = new Map([
  ["alias", "alias"],
  ["aliases", "alias"],
  ["summary", "summary"],
  ["tags", "tag"],
  ["topics", "tag"],
  ["people", "tag"],
]);

/** The searchable frontmatter values, line by line, so that a citation points at the line that holds the words. */
function frontmatterFields(lines: readonly string[], bodyStartLine: number): Field[] {
  const fields: Field[] = [];
  let kind: FieldKind | undefined;
  // The closing delimiter is on line bodyStartLine - 1.
  for (let i = 1; i < bodyStartLine - 2; i++) {
    const line = lines[i] ?? "";
    if (/^\s*#/.test(line)) continue;
    const key = /^(["']?)([A-Za-z_][\w-]*)\1\s*:(.*)$/.exec(line);
    let value = line;
    if (key !== null) {
      kind = FRONTMATTER_FIELDS.get((key[2] ?? "").toLowerCase());
      value = key[3] ?? "";
      if (!/^\s*["'[]/.test(value)) value = value.replace(/(^|\s)#.*$/, "");
    } else {
      // Only indented lines and list items continue a key; anything else is a key this does not read.
      if (!/^(\s|-)/.test(line)) kind = undefined;
      value = value.replace(/^\s*-\s+/, "");
    }
    if (kind === undefined) continue;
    const text = value
      .trim()
      .replace(/^[>|][+-]?\d*$/, "")
      .replace(/^[["']+|[\]"']+$/g, "")
      .trim();
    if (text !== "") fields.push({ kind, line: i + 1, text });
  }
  return fields;
}

function firstHeading(body: string): string | undefined {
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const marker = FENCE.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    } else if (fence === null) {
      const title = /^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line)?.[1];
      if (title !== undefined) return title;
    }
  }
  return undefined;
}

/** Names from a table such as `| Name | Aliases |` (the first table of a note). */
function tableAliases(path: VaultPath, body: string): string[][] | null {
  const { table } = parseFirstTable(path, body);
  if (table === null) return [];
  // A note is one searchable document. Its snippets and body would still expose a withheld row.
  if (table.rows.some((row) => withheld(Object.entries(row.cells)))) return null;
  const header = (names: readonly string[]) => table.headers.find((h) => names.includes(h.trim().toLowerCase()));
  const name = header(["name", "person"]);
  const alias = header(["alias", "aliases", "aka", "also known as", "nickname", "nicknames"]);
  if (name === undefined || alias === undefined) return [];
  return table.rows.flatMap((row) => {
    const group = [...strings([row.cells[name]]), ...strings(row.cells[alias])];
    return group.length > 1 ? [group] : [];
  });
}

function noteEntry(path: VaultPath, raw: string): Entry | null {
  const { frontmatter: meta, body, bodyStartLine, issues } = parseMarkdown(path, raw);
  // A file whose frontmatter cannot be read may be marked private: leave it out. Doctor reports it.
  if (issues.length > 0 || meta?.["type"] === "registry" || withheld(Object.entries(meta ?? {}))) return null;
  const named = typeof meta?.["title"] === "string" ? clean(meta["title"]) : "";
  const fileName = path.split("/").at(-1)?.replace(/\.md$/i, "") ?? path;
  const title = (named || clean(firstHeading(body) ?? "") || clean(fileName)).slice(0, TITLE_LIMIT);
  const own = [...strings(meta?.["aliases"]), ...strings(meta?.["alias"])];
  const groups = tableAliases(path, body);
  if (groups === null) return null;
  const aliases = [...(own.length > 0 ? [[title, ...own]] : []), ...groups];
  const fields = frontmatterFields(normalizeText(raw).split("\n"), bodyStartLine);
  return {
    kind: "note",
    title,
    path,
    line: bodyStartLine,
    text: body,
    ...(fields.length > 0 ? { fields } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
  };
}

/** Valid and invalid rows alike: an invalid row is still something the vault says. */
function datasetEntries(dataset: DatasetRecord): Entry[] {
  const { fields, primaryKey } = dataset.resource.schema;
  const key = primaryKey.length === 1 ? primaryKey[0] : undefined;
  const rows = [
    ...(dataset.rows ?? []).map((row) => ({
      line: row.line,
      cells: [...row.values].map(([name, value]) => [name, value.key] as const),
    })),
    ...dataset.invalidRows.map((row) => ({
      line: row.line,
      cells: fields.flatMap(({ name }) => {
        const value = row.values[name];
        return value === undefined ? [] : [[name, value] as const];
      }),
    })),
  ];
  return rows.flatMap((row) => {
    if (withheld(row.cells)) return [];
    const id = row.cells.find(([name]) => name === key)?.[1];
    return [
      {
        kind: "dataset" as const,
        title: dataset.name,
        path: dataset.path,
        line: row.line,
        text: row.cells.map(([, value]) => value).join(" · "),
        ...(id !== undefined ? { id } : {}),
      },
    ];
  });
}

const byLocation = (a: { path: string; line: number }, b: { path: string; line: number }): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line;

export function contextEntries(snapshot: VaultSnapshot, files: ReadonlyMap<VaultPath, string>): Entry[] {
  const entries: Entry[] = [];
  const registries = new Set(snapshot.registries.map((r) => r.path));
  for (const [path, raw] of files) {
    if (!visiblePath(path) || !path.endsWith(".md") || registries.has(path)) continue;
    const entry = noteEntry(path, raw);
    if (entry !== null) entries.push(entry);
  }
  for (const registry of snapshot.registries) {
    if (!visiblePath(registry.path)) continue;
    const { frontmatter } = parseMarkdown(registry.path, files.get(registry.path) ?? "");
    if (withheld(Object.entries(frontmatter ?? {}))) continue;
    for (const row of registry.rows) {
      if (withheld(Object.entries(row.cells))) continue;
      const id = row.cells["id"];
      entries.push({
        kind: "registry",
        path: registry.path,
        line: row.line,
        title: clean(row.cells["title"] ?? row.cells["decision"] ?? registry.schema).slice(0, TITLE_LIMIT),
        text: registry.headers
          .map((h) => row.cells[h] ?? "")
          .filter(Boolean)
          .join(" · "),
        ...(id !== undefined ? { id } : {}),
      });
    }
  }
  for (const dataset of snapshot.datasets.values()) {
    if (visiblePath(dataset.path)) entries.push(...datasetEntries(dataset));
  }
  return entries.sort(byLocation);
}

/** A dataset the search cannot read: its file is not indexed, so it may hold matches that no result shows. */
export interface UnreadableDataset {
  readonly path: VaultPath;
  readonly reason: "header-mismatch";
}

/**
 * Datasets whose CSV header does not match the declared schema. Their rows are never indexed (a shifted or
 * renamed column could put one field's value under another's name), so a lookup says so instead of looking
 * empty. Only paths the search may read are named: a hidden path, and the header's column names, stay out.
 */
export function unreadableDatasets(snapshot: VaultSnapshot): UnreadableDataset[] {
  const paths = new Set<VaultPath>();
  for (const found of snapshot.issues) {
    if (found.code === "dataset.header-mismatch" && visiblePath(found.path)) paths.add(found.path);
  }
  return [...paths].sort().map((path) => ({ path, reason: "header-mismatch" as const }));
}

const SPECIAL: Readonly<Record<string, string>> = {
  ß: "ss",
  ø: "o",
  ł: "l",
  đ: "d",
  æ: "ae",
  œ: "oe",
  ı: "i",
  ς: "σ",
  "‘": "'",
  "’": "'",
};

/** Case, diacritic and width folding, applied alike to queries and records. */
function fold(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the plain-ASCII shortcut covers the whole range
  if (/^[\x00-\x7f]*$/.test(text)) return text.toLowerCase();
  return text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toLowerCase()
    .replace(/[ßøłđæœıς‘’]/g, (c) => SPECIAL[c] ?? c);
}

const squash = (text: string): string => fold(text).replace(/[\s\p{Cc}]+/gu, " ");

interface Line {
  readonly line: number;
  readonly raw: string;
  readonly folded: string;
  readonly heading: boolean;
}

interface Indexed {
  readonly title: string;
  readonly alias: string;
  readonly summary: string;
  readonly tag: string;
  readonly heading: string;
  readonly path: string;
  readonly body: string;
  /** Frontmatter lines first, then body lines: physical order. */
  readonly lines: readonly Line[];
}

// Entries never change, so each is folded once however many searches the dashboard runs.
const cache = new WeakMap<Entry, Indexed>();

function indexed(entry: Entry): Indexed {
  const known = cache.get(entry);
  if (known !== undefined) return known;
  const fields = entry.fields ?? [];
  let fence = false;
  const body = entry.text.split(/\r?\n/).map((raw, i): Line => {
    if (entry.kind === "note" && FENCE.test(raw)) fence = !fence;
    const heading = entry.kind === "note" && !fence && HEADING.test(raw);
    return { line: entry.line + i, raw, folded: squash(raw), heading };
  });
  const lines = [...fields.map((f): Line => ({ ...f, raw: f.text, folded: squash(f.text), heading: false })), ...body];
  const of = (kind: FieldKind) => squash(fields.flatMap((f) => (f.kind === kind ? [f.text] : [])).join(" "));
  const path = squash(entry.path.replace(/\.(md|csv)$/i, ""));
  // A dataset's title is the dataset's name, shared by every row: it says no more than a path does.
  const dataset = entry.kind === "dataset";
  const result: Indexed = {
    title: dataset ? "" : squash(entry.title),
    path: dataset ? `${path} ${squash(entry.title)}` : path,
    alias: of("alias"),
    summary: of("summary"),
    tag: of("tag"),
    heading: body
      .filter((l) => l.heading)
      .map((l) => l.folded)
      .join(" "),
    body: body.map((l) => l.folded).join(" "),
    lines,
  };
  cache.set(entry, result);
  return result;
}

interface Term {
  readonly text: string;
  /** Match whole words only (an alias, which must not match inside another word). */
  readonly whole: boolean;
}

interface Match {
  /** 0 none, 1 inside a word, 2 start of a word, 3 whole word. */
  readonly quality: number;
  readonly at: number;
}

const WORD = /[\p{L}\p{N}]/u;

function find(text: string, term: Term): Match {
  // One or two letters inside a word are noise; `L-001` must not match `L-0012`.
  const short = /^[a-z0-9]{1,2}$/.test(term.text);
  const id = /^[a-z]{1,4}-\d{3,}$/.test(term.text);
  const least = term.whole ? 3 : short ? 2 : 1;
  let best: Match = { quality: 0, at: -1 };
  for (let at = text.indexOf(term.text); at >= 0; at = text.indexOf(term.text, at + 1)) {
    const after = text.charAt(at + term.text.length);
    if (id && /\d/.test(after)) continue;
    const starts = at === 0 || !WORD.test(text.charAt(at - 1));
    const quality = !starts ? 1 : WORD.test(after) ? 2 : 3;
    if (quality >= least && quality > best.quality) best = { quality, at };
    if (quality === 3) break;
  }
  return best;
}

/** One thing the query asks for: its words, or any other name the vault gives it. */
interface Unit {
  readonly words: readonly Term[];
  readonly synonyms: readonly Term[];
}

const MAX_WORDS = 32;

function queryWords(query: string): string[] {
  return squash(query)
    .split(" ")
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/'s$/, "") || word)
    .filter(Boolean)
    .slice(0, MAX_WORDS);
}

function synonymsOf(entries: readonly Entry[]): Map<string, Set<string>> {
  const synonyms = new Map<string, Set<string>>();
  for (const entry of entries) {
    for (const group of entry.aliases ?? []) {
      const names = group.map((name) => queryWords(name).join(" ")).filter((name) => name.length > 1);
      for (const name of names) {
        const others = synonyms.get(name) ?? new Set<string>();
        for (const other of names) if (other !== name) others.add(other);
        synonyms.set(name, others);
      }
    }
  }
  return synonyms;
}

function parseQuery(entries: readonly Entry[], query: string): Unit[] {
  const words = queryWords(query);
  const synonyms = synonymsOf(entries);
  const units: Unit[] = [];
  const word = (text: string): Term => ({ text, whole: false });
  for (let i = 0; i < words.length; ) {
    // The longest run of words that is a known name; otherwise a single word.
    let length = words.length - i;
    while (length > 1 && !synonyms.has(words.slice(i, i + length).join(" "))) length--;
    const run = words.slice(i, i + length);
    const others = [...(synonyms.get(run.join(" ")) ?? [])].sort();
    units.push({ words: run.map(word), synonyms: others.map((text) => ({ text, whole: true })) });
    i += length;
  }
  return units;
}

/** Points by match quality (inside a word, start of a word, whole word) for each place a word can be found. */
const WEIGHTS = [
  ["title", [16, 30, 40]],
  ["alias", [14, 28, 36]],
  ["summary", [8, 15, 20]],
  ["tag", [8, 15, 20]],
  ["heading", [6, 12, 16]],
  ["path", [4, 9, 12]],
  ["body", [2, 6, 8]],
] as const;

/** The best place a term is found, plus one point for each other place. 0 when absent. */
function termScore(doc: Indexed, term: Term): number {
  let best = 0;
  let places = 0;
  for (const [place, points] of WEIGHTS) {
    const { quality } = find(doc[place], term);
    if (quality === 0) continue;
    places++;
    best = Math.max(best, points[quality - 1] ?? 0);
  }
  return places === 0 ? 0 : best + places - 1;
}

/** An area's dated history (`areas/<area>/history.md`): it says how things got here, not where they stand. */
const HISTORY_NOTE = /^areas\/[^/]+\/history\.md$/;
/** Points a history note gives up, and a status note gains (+2), so the current state leads a tie. A hit is never removed. */
const HISTORY_PENALTY = 6;

/** Null when the entry does not have everything the query asks for. */
function rank(entry: Entry, doc: Indexed, units: readonly Unit[], words: readonly string[]): number | null {
  const score = rankText(entry, doc, units, words);
  return score !== null && entry.kind === "note" && HISTORY_NOTE.test(entry.path) && !words.includes("history")
    ? Math.max(score - HISTORY_PENALTY, 1)
    : score;
}

function rankText(entry: Entry, doc: Indexed, units: readonly Unit[], words: readonly string[]): number | null {
  let score = entry.path.endsWith("/status.md") ? 2 : 0;
  for (const unit of units) {
    let direct = 0;
    for (const term of unit.words) {
      const points = termScore(doc, term);
      if (points === 0) {
        direct = 0;
        break;
      }
      direct += points;
    }
    let other = 0;
    for (const term of unit.synonyms) other = Math.max(other, termScore(doc, term));
    // Another name for the same thing ranks below the words the user typed.
    const best = Math.max(direct, Math.round(other * 0.6));
    if (best === 0) return null;
    score += best;
  }
  if (words.length === 0) return score;
  const phrase = words.join(" ");
  if (doc.title === phrase) score += 50;
  // Only for IDs such as `L-001`: a row numbered `1` or keyed by a plain word is not what such a query means.
  const id = fold(entry.id ?? "");
  if (/\p{L}/u.test(id) && /\d/.test(id) && words.includes(id)) score += 100;
  if (words.length > 1) {
    if (doc.title.includes(phrase) || doc.alias.includes(phrase)) score += 30;
    else if (doc.summary.includes(phrase)) score += 20;
    else if (doc.body.includes(phrase)) score += 12;
    if (doc.lines.some((line) => words.every((word) => line.folded.includes(word)))) score += 8;
  }
  return score;
}

const EXCERPT_LENGTH = 220;
const EXCERPT_LEAD = 60;

/** The position in `raw` of each UTF-16 unit of `fold(raw)`. */
function foldPositions(raw: string): { folded: string; positions: number[] } {
  let folded = "";
  const positions: number[] = [];
  let at = 0;
  for (const char of raw) {
    const out = squash(char);
    for (let i = 0; i < out.length; i++) positions.push(at);
    folded += out;
    at += char.length;
  }
  return { folded, positions };
}

/** A bounded, one-line piece of `raw` around the best occurrence of any term. */
function window(raw: string, terms: readonly Term[]): string {
  let start = 0;
  if (raw.length > EXCERPT_LENGTH) {
    const { folded, positions } = foldPositions(raw);
    let best: Match = { quality: 0, at: -1 };
    for (const term of terms) {
      const match = find(folded, term);
      if (match.quality > best.quality || (match.quality === best.quality && match.at >= 0 && match.at < best.at))
        best = match;
    }
    const center = positions[best.at] ?? 0;
    start = Math.max(0, center - EXCERPT_LEAD);
    const space = raw.indexOf(" ", start);
    if (start > 0 && space >= 0 && space < center) start = space + 1;
  }
  // Never split a surrogate pair.
  if (/[\udc00-\udfff]/.test(raw.charAt(start))) start--;
  let end = Math.min(raw.length, start + EXCERPT_LENGTH);
  if (/[\ud800-\udbff]/.test(raw.charAt(end - 1))) end--;
  const text = clean(raw.slice(start, end));
  return `${start > 0 ? "…" : ""}${text}${end < raw.length ? "…" : ""}`;
}

/** The line to cite: the one with most of what was asked, else the summary or the first line of prose. */
function cite(entry: Entry, doc: Indexed, terms: readonly Term[], phrase: string): { line: number; excerpt: string } {
  const title = squash(entry.title);
  let best: Line | undefined;
  let bestScore = 0;
  for (const line of doc.lines) {
    // The title is shown anyway, so its own heading line adds nothing.
    if (line.heading && line.folded.replace(/^ ?#+ |( #+)? ?$/g, "") === title) continue;
    let score = 0;
    for (const term of terms) {
      const { quality } = find(line.folded, term);
      if (quality > 0) score += 10 + quality;
    }
    if (score === 0) continue;
    if (phrase !== "" && line.folded.includes(phrase)) score += 20;
    // Any matching text beats a matching heading.
    if (!line.heading) score += 1000;
    if (score > bestScore) {
      best = line;
      bestScore = score;
    }
  }
  const prose = (l: Line) => !l.heading && !/^\s*($|```|~~~|<!--|\|?\s*:?-{3,})/.test(l.raw);
  const summary = entry.fields?.find((f) => f.kind === "summary");
  const chosen =
    best ??
    (summary !== undefined ? doc.lines.find((l) => l.line === summary.line) : undefined) ??
    doc.lines.find((l) => l.line >= entry.line && prose(l));
  return chosen === undefined
    ? { line: entry.line, excerpt: "" }
    : {
        // A record is cited at the line where it starts, as doctor and the data view do.
        line: entry.kind === "dataset" ? entry.line : chosen.line,
        excerpt: window(chosen.raw, terms),
      };
}

/**
 * Entries that have every word of the query (or another declared name for it), best first; ties are broken
 * by path and line. An empty query lists everything. `line` and `excerpt` are computed when first read, so
 * a long result list costs only what is shown.
 */
export function findContext(entries: readonly Entry[], query: string) {
  const units = parseQuery(entries, query);
  const words = units.flatMap((u) => u.words.map((t) => t.text));
  const terms = units.flatMap((u) => [...u.words, ...u.synonyms]);
  const phrase = words.length > 1 ? words.join(" ") : "";
  return entries
    .flatMap((entry) => {
      const score = rank(entry, indexed(entry), units, words);
      return score === null ? [] : [{ entry, score }];
    })
    .sort((a, b) => b.score - a.score || byLocation(a.entry, b.entry))
    .map(({ entry, score }) => {
      let found: { line: number; excerpt: string } | undefined;
      const citation = () => {
        found ??= cite(entry, indexed(entry), terms, phrase);
        return found;
      };
      return {
        kind: entry.kind,
        title: entry.title,
        path: entry.path,
        get line() {
          return citation().line;
        },
        get excerpt() {
          return citation().excerpt;
        },
        score,
      };
    });
}
