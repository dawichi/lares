/**
 * Permission loss under the dashboard's web-mode read path, on a fictional vault (permissions-probe.ts), and the
 * warning it shows. Real permission bits are POSIX only (root ignores them); leaving single entries out of a
 * listing for lack of permission is macOS only, and simulated elsewhere.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IncompleteData } from "../src/components/IncompleteData.tsx";

interface Seen {
  readonly kind: string;
  readonly message?: string;
  readonly files: string[];
  readonly missing: string[];
  readonly partial: string[];
  readonly unreadable: string[];
  readonly requests: string[];
}
interface Scenario {
  readonly first: Seen;
  readonly lost: Seen;
  readonly back: Seen;
}

const BITS = process.platform !== "win32" && process.getuid?.() !== 0;
const MACOS = BITS && process.platform === "darwin";

let out: {
  simulated: Scenario;
  unenterable: Scenario;
  roots: Scenario[];
  files: Scenario;
  folder: Scenario;
};

beforeAll(async () => {
  const probe = Bun.spawn([process.execPath, fileURLToPath(new URL("./permissions-probe.ts", import.meta.url))], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(probe.stdout).text(),
    new Response(probe.stderr).text(),
    probe.exited,
  ]);
  if (code !== 0) throw new Error(stderr);
  out = JSON.parse(stdout);
});

const warning = (state: Seen) =>
  renderToStaticMarkup(createElement(IncompleteData, { folders: state.missing, partial: state.partial }));

/** Listings only once per folder, and no read of anything the listings left out. */
function noExtraRequests(state: Seen) {
  expect(new Set(state.requests).size).toBe(state.requests.length);
  const reads = state.requests.filter((r) => r.startsWith("read ")).map((r) => r.slice(5));
  expect(reads.sort()).toEqual(state.files);
}

function partlyListed({ first, lost, back }: Scenario) {
  expect(first.partial).toEqual([]);
  expect(warning(first)).toBe("");
  expect(lost.partial).toEqual(["", "work/deep"]);
  expect(lost.missing).toEqual([]);
  expect(lost.files).toEqual([".lares/manifest.yaml", ".lares/schemas/datasets/events.resource.json", "home/note.md"]);
  expect(warning(lost)).toContain("vault root, work/deep");
  expect(warning(lost)).not.toMatch(/events\.csv|plan\.md|Folders that can&#x27;t be read/);
  noExtraRequests(lost);
  expect(back.partial).toEqual([]);
  expect(back.files).toEqual(first.files);
  expect(warning(back)).toBe("");
}

test("entries left out of a listing are warned about, without extra requests, and the warning clears", () => {
  partlyListed(out.simulated);
});

describe.skipIf(!BITS)("real permission bits", () => {
  test("a folder that can be read but not entered is missing, not partial, and recovers", () => {
    const { lost, back } = out.unenterable;
    expect(lost.missing).toEqual(["work/deep"]);
    expect(lost.partial).toEqual([]);
    expect(lost.files).toContain("home/note.md");
    expect(warning(lost)).toContain("Folders that can&#x27;t be read: work/deep");
    expect(back.missing).toEqual([]);
    expect(back.files).toContain("work/deep/plan.md");
    expect(warning(back)).toBe("");
  });

  test("an unreadable root fails the load without an absolute path, then recovers", () => {
    expect(out.roots).toHaveLength(3);
    for (const { first, lost, back } of out.roots) {
      expect(lost).toMatchObject({ kind: "failed", message: "vault: permission denied" });
      expect(back.files).toEqual(first.files);
    }
  });
});

describe.skipIf(!MACOS)("real permission bits (macOS)", () => {
  test("denied files at the root and nested leave their siblings and a warning", () => {
    partlyListed(out.files);
  });

  test("a folder with no access at all is reported on its parent", () => {
    const { lost, back } = out.folder;
    expect(lost.partial).toEqual(["work"]);
    expect(lost.missing).toEqual([]);
    expect(lost.files).not.toContain("work/deep/plan.md");
    expect(back.partial).toEqual([]);
  });
});
