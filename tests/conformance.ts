/**
 * Runner for the shared conformance suite (fixtures/conformance/vault-access.json, LARES-045). The Rust crate
 * runs the same file in desktop/vault-access/tests/conformance.rs.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FIXTURES } from "./helpers.ts";

interface Node {
  readonly path: string;
  readonly text?: string;
  readonly hex?: string;
  readonly repeat?: string;
  readonly count?: number;
  readonly dir?: boolean;
  readonly symlink?: string;
}
export interface Case {
  readonly name: string;
  readonly allow: readonly string[];
  readonly op: "list" | "read";
  readonly path: string;
  readonly entries?: unknown;
  readonly text?: string;
  readonly error?: string;
  readonly message?: string;
  readonly unix?: boolean;
}
export interface OpenCase {
  readonly name: string;
  readonly root: string;
  readonly allow: readonly string[];
  readonly error: string;
  readonly message?: string;
}
export interface Suite {
  readonly limit: number;
  readonly tree: readonly Node[];
  readonly cases: readonly Case[];
  readonly opens: readonly OpenCase[];
}

export const SUITE_PATH = join(FIXTURES, "conformance/vault-access.json");

export async function loadSuite(): Promise<Suite> {
  return (await Bun.file(SUITE_PATH).json()) as Suite;
}

export function buildTree(suite: Suite): { root: string; cleanup: () => void } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-conformance-")));
  for (const node of suite.tree) {
    const path = join(root, node.path);
    if (node.dir === true) {
      mkdirSync(path, { recursive: true });
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    if (node.symlink !== undefined) {
      if (process.platform !== "win32") symlinkSync(node.symlink, path);
      continue;
    }
    const bytes =
      node.text !== undefined
        ? Buffer.from(node.text, "utf8")
        : node.hex !== undefined
          ? Buffer.from(node.hex, "hex")
          : Buffer.from((node.repeat ?? "").repeat(node.count ?? 0), "utf8");
    writeFileSync(path, bytes);
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export type Outcome = { readonly ok: unknown } | { readonly error: string; readonly message: string };

/** Compares an outcome with a case's expectation; returns a failure line or null. */
export function judge(c: Case, outcome: Outcome): string | null {
  if (c.error === undefined) {
    const expected = c.op === "list" ? c.entries : c.text;
    if ("ok" in outcome && Bun.deepEquals(outcome.ok, expected, true)) return null;
  } else if ("error" in outcome && outcome.error === c.error && outcome.message === c.message) {
    return null;
  }
  return `${c.name}: got ${JSON.stringify(outcome)}`;
}

export function applies(c: Case): boolean {
  return c.unix !== true || process.platform !== "win32";
}
