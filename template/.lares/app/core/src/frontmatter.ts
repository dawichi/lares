import { isMap, parseDocument } from "yaml";
import { type DataIssue, issue } from "./issues.ts";
import { normalizeText } from "./text.ts";
import type { VaultPath } from "./vault-path.ts";

export interface ParsedMarkdown {
  /** Frontmatter as plain data, or null when the file has none (or it is invalid). */
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
  readonly body: string;
  /** 1-based line where the body starts in the original file. */
  readonly bodyStartLine: number;
  readonly issues: readonly DataIssue[];
}

/**
 * A line that a person, an editor or another reader could take for a frontmatter edge: `---` (or the closing `...`)
 * with spaces, tabs or invisible characters around it. Only an exact `---` opens frontmatter here.
 */
// A closing edge may not be indented: an indented `---` can be text inside a block scalar (`notes: |`).
const LOOSE_EDGE = /^\p{Cf}*(?:---|\.\.\.)[\s\p{Cf}]*$/u;
const LOOSE_OPENING = /^[\s\p{Cf}]*---[\s\p{Cf}]*$/u;

/**
 * Splits and parses YAML frontmatter delimited by `---` lines at the very start of the file.
 * Uses the YAML 1.2 core schema: dates stay strings (`2026-01-01`), there are no custom tags.
 * Never throws: invalid YAML is reported as an issue.
 *
 * Fails closed: frontmatter may carry the privacy keys (`private`, `audience`, `processing`), so a file whose
 * frontmatter edges are malformed (an opening `---` with spaces around it or after blank lines, a closing edge with
 * spaces around it) is an issue with `frontmatter: null`, never a file without frontmatter. Readers that leave out
 * files with issues (search, context, export, area pages) then leave it out too.
 */
export function parseMarkdown(path: VaultPath, rawText: string): ParsedMarkdown {
  const text = normalizeText(rawText);
  const lines = text.split("\n");
  if (lines[0] !== "---") {
    const first = lines.findIndex((line) => line.trim() !== "" && !/^[\s\p{Cf}]*$/u.test(line));
    const opening = first === -1 ? undefined : lines[first];
    if (opening === undefined || !LOOSE_OPENING.test(opening)) {
      return { frontmatter: null, body: text, bodyStartLine: 1, issues: [] };
    }
    return {
      frontmatter: null,
      body: text,
      bodyStartLine: 1,
      issues: [
        issue(
          "frontmatter.invalid-yaml",
          path,
          "Frontmatter must start with --- alone on the first line (no spaces, blank lines or invisible characters before it)",
          { line: first + 1 },
        ),
      ],
    };
  }

  const closing = lines.findIndex((line, index) => index > 0 && LOOSE_EDGE.test(line));
  if (closing !== -1 && lines[closing] !== "---" && lines[closing] !== "...") {
    return {
      frontmatter: null,
      body: text,
      bodyStartLine: 1,
      issues: [
        issue(
          "frontmatter.invalid-yaml",
          path,
          "Frontmatter must end with --- alone on its line (no spaces or invisible characters around it)",
          { line: closing + 1 },
        ),
      ],
    };
  }
  if (closing === -1) {
    return {
      frontmatter: null,
      body: text,
      bodyStartLine: 1,
      issues: [issue("frontmatter.invalid-yaml", path, "Frontmatter starts with --- but is never closed", { line: 1 })],
    };
  }

  const source = lines.slice(1, closing).join("\n");
  const body = lines.slice(closing + 1).join("\n");
  const bodyStartLine = closing + 2;
  const doc = parseDocument(source, { schema: "core", uniqueKeys: true, prettyErrors: true });

  const firstError = doc.errors[0];
  if (firstError !== undefined) {
    const line = firstError.linePos?.[0].line;
    return {
      frontmatter: null,
      body,
      bodyStartLine,
      issues: [
        issue(
          "frontmatter.invalid-yaml",
          path,
          `Invalid YAML in frontmatter (${firstError.code}): ${firstError.message.split("\n")[0] ?? ""}`,
          {
            line: line !== undefined ? line + 1 : 1,
          },
        ),
      ],
    };
  }

  if (doc.contents === null) return { frontmatter: {}, body, bodyStartLine, issues: [] };
  if (!isMap(doc.contents)) {
    return {
      frontmatter: null,
      body,
      bodyStartLine,
      issues: [issue("frontmatter.not-mapping", path, "Frontmatter must be a key: value mapping", { line: 2 })],
    };
  }
  // Valid syntax can still fail to convert: an alias to an anchor that does not exist (`tags: *important*`), or an
  // alias expansion over the library's limit. Report it like any invalid YAML instead of throwing.
  let frontmatter: Record<string, unknown>;
  try {
    frontmatter = doc.toJS({ maxAliasCount: 100 }) as Record<string, unknown>;
  } catch (error) {
    return {
      frontmatter: null,
      body,
      bodyStartLine,
      issues: [
        issue("frontmatter.invalid-yaml", path, `Invalid YAML in frontmatter: ${yamlFailure(error)}`, { line: 2 }),
      ],
    };
  }
  return { frontmatter, body, bodyStartLine, issues: [] };
}

/** A short, value-free reason for a YAML conversion failure (the library's message can quote the source). */
export function yamlFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/alias/i.test(message) && /unresolved/i.test(message)) {
    return "an alias (*name) refers to no anchor; quote a value that starts with *";
  }
  if (/alias/i.test(message)) return "too many or excessive aliases";
  return "the value cannot be read";
}
