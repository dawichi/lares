import { describe, expect, test } from "bun:test";
import {
  buildLock,
  checkIntegrity,
  customizedPaths,
  hashFile,
  isLockable,
  parseLock,
  serializeLock,
} from "../src/index.ts";

// A stand-in hash for the pure rules (the CLI uses platform SHA-256): 64 hex chars derived from the text.
const fakeSha = (text: string) => {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h.toString(16).padStart(8, "0").repeat(8);
};
const REF = { repository: "https://example.invalid/lares.git", tag: "v0.1.0", commit: "a".repeat(40) };

describe("upstream.lock", () => {
  test("CRLF and LF content hash the same; a BOM is content", () => {
    expect(hashFile("a\r\nb\r\n", fakeSha)).toBe(hashFile("a\nb\n", fakeSha));
    expect(hashFile("a\rb", fakeSha)).toBe(hashFile("a\nb", fakeSha));
    expect(hashFile("﻿a", fakeSha)).not.toBe(hashFile("a", fakeSha));
  });

  test("serialize → parse round-trips, deterministically sorted; vault-local files are never locked", () => {
    const files = new Map([
      [".lares/schemas/types/status.schema.json", "{}"],
      [".lares/app/cli/src/main.ts", "x"],
      [".lares/manifest.yaml", "lares: 0.1.0"],
      [".lares/app/CUSTOM.md", "# custom"],
      [".lares/app/core/node_modules/yaml/index.js", "x"],
      [".lares/state/turn.json", "{}"],
    ]);
    const text = serializeLock(buildLock(REF, files, fakeSha));
    const parsed = parseLock(text);
    if (!parsed.ok) throw new Error(parsed.message);
    expect([...parsed.lock.files.keys()]).toEqual([
      ".lares/app/cli/src/main.ts",
      ".lares/schemas/types/status.schema.json",
    ]);
    expect(parsed.lock.upstream).toEqual(REF);
    expect(serializeLock(parsed.lock)).toBe(text);
    expect(parseLock(serializeLock(buildLock(REF, new Map(), fakeSha))).ok).toBe(true);
  });

  test("malformed locks are rejected", () => {
    expect(parseLock("files: {}").ok).toBe(false);
    expect(parseLock(`upstream: {repository: r, tag: t, commit: c}\nfiles:\n  a: sha256:nothex\n`).ok).toBe(false);
  });

  test("isLockable", () => {
    expect(isLockable(".lares/upstream.lock")).toBe(false);
    expect(isLockable(".lares/hooks/pre-commit")).toBe(true);
    expect(isLockable("areas/media-log/AGENTS.md")).toBe(true);
    expect(isLockable(".lares/app/desktop/target/debug/lares-dashboard")).toBe(false);
    expect(isLockable(".lares/app/desktop/ui/dist/index.html")).toBe(false);
    expect(isLockable(".lares/app/desktop/vault-access/src/lib.rs")).toBe(true);
  });
});

describe("checkIntegrity", () => {
  const lock = buildLock(
    REF,
    new Map([
      [".lares/app/cli/src/main.ts", "code"],
      [".lares/hooks/pre-push", "hook"],
      [".lares/schemas/types/status.schema.json", "{}"],
      ["areas/media-log/AGENTS.md", "# agents"],
    ]),
    fakeSha,
  );
  const run = (current: Record<string, string | null>, executableFiles: string[] = [], custom: string[] = []) =>
    checkIntegrity({
      lock,
      current: new Map(
        [...lock.files.keys()].map((p) => [
          p,
          p in current
            ? current[p] === null
              ? null
              : hashFile(current[p] as string, fakeSha)
            : (lock.files.get(p) as string),
        ]),
      ),
      executableFiles,
      custom: new Set(custom),
    }).map((f) => `${f.severity} ${f.code} ${f.path}`);

  test("untouched framework: nothing to report", () => expect(run({})).toEqual([]));

  test("framework code edits are errors unless declared in CUSTOM.md", () => {
    expect(run({ ".lares/app/cli/src/main.ts": "edited" })).toEqual([
      "error safety.framework-modified .lares/app/cli/src/main.ts",
    ]);
    expect(run({ ".lares/app/cli/src/main.ts": "edited" }, [], [".lares/app/cli/src/main.ts"])).toEqual([
      "warning safety.framework-customized .lares/app/cli/src/main.ts",
    ]);
  });

  test("schemas and area AGENTS.md may be edited (merged on upgrade); removing them is a warning", () => {
    expect(run({ "areas/media-log/AGENTS.md": "# mine", ".lares/schemas/types/status.schema.json": "{ }" })).toEqual(
      [],
    );
    expect(run({ "areas/media-log/AGENTS.md": null })).toEqual([
      "warning safety.framework-customized areas/media-log/AGENTS.md",
    ]);
  });

  test("missing or added code is an error; node_modules never counts", () => {
    expect(run({ ".lares/hooks/pre-push": null })).toEqual(["error safety.framework-missing .lares/hooks/pre-push"]);
    expect(run({}, [".lares/hooks/pre-commit", ".lares/app/core/node_modules/x.js"])).toEqual([
      "error safety.framework-added .lares/hooks/pre-commit",
    ]);
  });

  test("CUSTOM.md declares paths in backticks", () => {
    expect([
      ...customizedPaths(
        "## Budget view\n- `.lares/app/ui/budget.tsx`\n- not a path: `foo`, a folder: `.lares/app/`\n",
      ),
    ]).toEqual([".lares/app/ui/budget.tsx"]);
  });
});
