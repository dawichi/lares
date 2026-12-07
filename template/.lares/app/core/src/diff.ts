/**
 * Added lines of a unified diff (`git diff --cached -U0 --no-color --no-ext-diff`), with their line
 * numbers in the new file. Used to secret-scan only what a commit adds. Pure.
 */
export interface AddedLines {
  /** Path in the new tree. */
  readonly path: string;
  readonly lines: readonly { readonly line: number; readonly text: string }[];
}

/** Undoes Git's C-style quoting of paths with special characters (`"a\\tb"`, octal UTF-8 bytes). */
export function unquoteGitPath(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"')) return raw;
  const body = raw.slice(1, -1);
  const escapes: Record<string, string> = {
    n: "\n",
    t: "\t",
    r: "\r",
    '"': '"',
    "\\": "\\",
    a: "\x07",
    b: "\b",
    f: "\f",
    v: "\v",
  };
  let out = "";
  let bytes = ""; // pending octal-escaped UTF-8 bytes, as %XX for decodeURIComponent (no runtime APIs in core)
  const flush = () => {
    if (bytes === "") return;
    try {
      out += decodeURIComponent(bytes);
    } catch {
      out += "\uFFFD";
    }
    bytes = "";
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body.charAt(i);
    const next = body.charAt(i + 1);
    if (ch === "\\" && /[0-7]/.test(next)) {
      bytes += `%${Number.parseInt(body.slice(i + 1, i + 4), 8)
        .toString(16)
        .padStart(2, "0")}`;
      i += 3;
      continue;
    }
    flush();
    if (ch === "\\") {
      out += escapes[next] ?? next;
      i += 1;
    } else out += ch;
  }
  flush();
  return out;
}

export function parseAddedLines(diff: string): AddedLines[] {
  const files: AddedLines[] = [];
  let current: { path: string; lines: { line: number; text: string }[] } | null = null;
  let next = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = null;
      inHunk = false;
    } else if (!inHunk && line.startsWith("+++ ")) {
      const target = unquoteGitPath(line.slice(4).replace(/\t$/, ""));
      if (target === "/dev/null") current = null;
      else {
        current = { path: target.replace(/^"?b\//, "").replace(/^b\//, ""), lines: [] };
        files.push(current);
      }
    } else if (line.startsWith("@@")) {
      const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      next = match ? Number(match[1]) : 0;
      inHunk = true;
    } else if (inHunk && current !== null && line.startsWith("+")) {
      current.lines.push({ line: next, text: line.slice(1) });
      next++;
    } else if (inHunk && line.startsWith(" ")) {
      next++;
    }
  }
  return files.filter((f) => f.lines.length > 0);
}
