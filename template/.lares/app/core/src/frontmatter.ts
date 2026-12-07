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
 * Splits and parses YAML frontmatter delimited by `---` lines at the very start of the file.
 * Uses the YAML 1.2 core schema: dates stay strings (`2026-01-01`), there are no custom tags.
 * Never throws: invalid YAML is reported as an issue.
 */
export function parseMarkdown(path: VaultPath, rawText: string): ParsedMarkdown {
  const text = normalizeText(rawText);
  const lines = text.split("\n");
  if (lines[0] !== "---") return { frontmatter: null, body: text, bodyStartLine: 1, issues: [] };

  const closing = lines.findIndex((line, index) => index > 0 && (line === "---" || line === "..."));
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
  return { frontmatter: doc.toJS() as Record<string, unknown>, body, bodyStartLine, issues: [] };
}
