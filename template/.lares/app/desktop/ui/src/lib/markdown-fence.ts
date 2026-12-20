/**
 * Fenced code in note and area-page Markdown, read the same way as the core's page parser (`parsePageBody`): a
 * fence opens on a line of three or more backticks or tildes (up to three spaces of indent), and closes only on a
 * line of the same mark, at least as long as the opening one, with nothing but spaces or tabs after it. Anything in
 * between is literal code, so a `lares-view` example inside a longer or different fence stays an example. A fence
 * that never closes is shown literally, opening line included, instead of swallowing the rest of the page unseen.
 * Pure, and it always moves forward, so malformed input cannot loop.
 */

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

export interface OpeningFence {
  readonly char: string;
  readonly length: number;
  readonly indent: number;
}

/** The fence a line opens, or undefined. A backtick fence's info cannot hold a backtick (that is inline code). */
export function openingFence(line: string): OpeningFence | undefined {
  const match = FENCE_OPEN.exec(line);
  const marks = match?.[2];
  if (match === null || marks === undefined) return undefined;
  if (marks.startsWith("`") && (match[3] ?? "").includes("`")) return undefined;
  return { char: marks.charAt(0), length: marks.length, indent: (match[1] ?? "").length };
}

/** Whether a line closes the given fence. */
export function closesFence(line: string, fence: OpeningFence): boolean {
  const marks = FENCE_CLOSE.exec(line)?.[1];
  return marks?.startsWith(fence.char) === true && marks.length >= fence.length;
}

export interface FencedCode {
  /** The code as written, with up to the opening's indent removed from each line. */
  readonly text: string;
  /** The index of the first line after the fence (always greater than `from`). */
  readonly next: number;
  /** False when the fence never closed: `text` is then the whole rest of the input, opening line included. */
  readonly closed: boolean;
}

/** Reads the fenced code that starts at line `from`, or undefined when that line does not open a fence. */
export function readFencedCode(lines: readonly string[], from: number): FencedCode | undefined {
  const fence = openingFence(lines[from] ?? "");
  if (fence === undefined) return undefined;
  const body: string[] = [];
  for (let j = from + 1; j < lines.length; j++) {
    const line = lines[j] ?? "";
    if (closesFence(line, fence)) return { text: body.join("\n"), next: j + 1, closed: true };
    body.push(stripIndent(line, fence.indent));
  }
  return { text: lines.slice(from).join("\n"), next: lines.length, closed: false };
}

function stripIndent(line: string, max: number): string {
  let n = 0;
  while (n < max && line.charAt(n) === " ") n++;
  return line.slice(n);
}
