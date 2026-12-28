/** Release tags without signatures (ADR 0021): a named annotated tag, pinned to the commit that was reviewed. */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isolatedGit, parseBlobBatch, ReleaseCache } from "../template/.lares/app/cli/src/release.ts";
import { cleanupEvolutionFixtures, evolutionFixture, NEXT, OLD, write } from "./evolution-fixture.ts";

afterEach(cleanupEvolutionFixtures);

test("a lightweight tag resolves to the commit but cannot be a release target", () => {
  const f = evolutionFixture();
  const cache = new ReleaseCache(f.vault);
  try {
    expect(cache.fetch(f.source, OLD, true)).toBe(f.baseCommit);
    expect(() => cache.checkTag(OLD, f.baseCommit)).toThrow("annotated tag naming this release");
  } finally {
    cache.close();
  }
});

test("an annotated tag naming the release at the reviewed commit is accepted", () => {
  const f = evolutionFixture();
  f.release(NEXT);
  const cache = new ReleaseCache(f.vault);
  try {
    const commit = cache.fetch(f.source, NEXT, true);
    expect(commit).toBe(f.baseCommit);
    expect(() => cache.checkTag(NEXT, commit)).not.toThrow();
    expect(() => cache.checkTag(NEXT, commit, f.baseCommit)).not.toThrow();
  } finally {
    cache.close();
  }
});

test("an alias of a release tag object under another name is refused", () => {
  const f = evolutionFixture();
  f.release(NEXT);
  const alias = "v1.2.0";
  f.git(f.source, "update-ref", `refs/tags/${alias}`, f.git(f.source, "rev-parse", `refs/tags/${NEXT}`));
  const cache = new ReleaseCache(f.vault);
  try {
    const commit = cache.fetch(f.source, alias, true);
    expect(() => cache.checkTag(alias, commit)).toThrow("annotated tag naming this release");
  } finally {
    cache.close();
  }
});

test("a tag pointing to a tree cannot resolve as a release commit", () => {
  const f = evolutionFixture();
  f.release(NEXT, "HEAD^{tree}");
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => cache.fetch(f.source, NEXT, true)).toThrow("rev-parse");
  } finally {
    cache.close();
  }
});

test("a tag moved after the review is refused: the install is pinned to the reviewed commit", () => {
  const f = evolutionFixture();
  f.release(NEXT);
  const reviewed = f.baseCommit;
  write(f.source, "template/.lares/app/cli/src/today.ts", "// Changed after the review.\n");
  f.commit(f.source);
  f.git(f.source, "tag", "-f", "-a", "-m", "Moved release", NEXT);
  const cache = new ReleaseCache(f.vault);
  try {
    const commit = cache.fetch(f.source, NEXT, true);
    expect(commit).not.toBe(reviewed);
    expect(() => cache.checkTag(NEXT, commit, reviewed)).toThrow("not at the reviewed commit");
  } finally {
    cache.close();
  }
});

test("release fetches refuse anything but a credential-free HTTPS upstream or an explicit local checkout", () => {
  const f = evolutionFixture();
  const cache = new ReleaseCache(f.vault);
  try {
    for (const source of [
      "http://example.invalid/lares.git",
      "git://example.invalid/lares.git",
      "https://user:secret@example.invalid/lares.git",
      "ssh://example.invalid/lares.git",
      f.source,
    ])
      expect(() => cache.fetch(source, NEXT, false)).toThrow("credential-free HTTPS");
    expect(() => cache.fetch(f.source, "main", true)).toThrow("exact vX.Y.Z release tag");
  } finally {
    cache.close();
  }
});

test("a release that can't be fetched names the tag and both possible causes (LARES-072)", () => {
  // Codex's retry.sh ended with `upgrade plan --tag v0.1.9`: "Release Git operation failed (-c)."
  const f = evolutionFixture();
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => cache.fetch(f.source, "v0.1.9", true)).toThrow(
      `Couldn't fetch release v0.1.9 from ${f.source}. Check that the tag exists and that the release source is reachable.`,
    );
  } finally {
    cache.close();
  }
});

/** The records `git cat-file --batch` prints: `<id> <type> <size>\n<content>\n`. */
const record = (oid: string, content: Uint8Array | string, type = "blob", size?: number) =>
  Buffer.concat([
    Buffer.from(`${oid} ${type} ${size ?? Buffer.byteLength(content)}\n`),
    Buffer.from(content),
    Buffer.from("\n"),
  ]);
const A = "a".repeat(40);
const B = "b".repeat(40);

/** Commits `template/` entries that a working tree could not hold (links, collisions) straight into the index. */
function releaseWithEntries(f: ReturnType<typeof evolutionFixture>, entries: [mode: string, path: string][]) {
  const file = write(f.root, "entry.txt", "An entry.\n");
  const oid = f.git(f.source, "hash-object", "-w", file);
  for (const [mode, path] of entries) f.git(f.source, "update-index", "--add", "--cacheinfo", `${mode},${oid},${path}`);
  f.git(f.source, "commit", "-qm", "Entries");
  f.release(NEXT);
}

test("one Git call reads every blob, byte for byte, including NUL, binary and large files", () => {
  const f = evolutionFixture();
  const data = join(f.source, "template/data");
  mkdirSync(data, { recursive: true });
  const header = `${"c".repeat(40)} blob 3\nabc\n`; // text that looks like a batch record
  const large = Buffer.alloc(3 * 1024 * 1024, "lares");
  for (let i = 0; i < 256; i++) large[i * 7919] = i;
  const expected = new Map<string, Buffer>([
    ["template/data/zero.bin", Buffer.from([0, 0xff, 0xfe, 0, 0x0a, 0x0a, 0x80, 0xc3, 0x28, 0])],
    ["template/data/empty.txt", Buffer.alloc(0)],
    ["template/data/no-newline.txt", Buffer.from("no newline at the end")],
    ["template/data/header.txt", Buffer.from(header)],
    ["template/data/crlf.txt", Buffer.from("one\r\ntwo\r\n")],
    ["template/data/large.bin", large],
    ["template/data/run.sh", Buffer.from("#!/bin/sh\n")],
  ]);
  for (const [path, bytes] of expected) writeFileSync(join(f.source, path), bytes);
  f.git(f.source, "add", "--all");
  f.git(f.source, "update-index", "--chmod=+x", "template/data/run.sh");
  f.git(f.source, "commit", "-qm", "Binary files");
  f.release(NEXT);
  const cache = new ReleaseCache(f.vault);
  try {
    const commit = cache.fetch(f.source, NEXT, true);
    const files = cache.files(commit, ["template"]);
    for (const [path, bytes] of expected) {
      const file = files.get(path);
      expect(file?.bytes.equals(bytes), path).toBe(true);
      expect(file?.executable, path).toBe(path.endsWith("run.sh"));
    }
    expect(files.get("template/.lares/app/cli/src/today.ts")?.bytes.toString()).toContain("First behavior.");
    expect(files.size).toBe(expected.size + 3); // plus the fixture's three app files
    expect(cache.files(commit, ["template/data/missing"]).size).toBe(0);
  } finally {
    cache.close();
  }
});

test.skipIf(process.platform === "win32")(
  "blobs are read with one `git cat-file --batch`, not one process per file",
  () => {
    const f = evolutionFixture();
    for (let i = 0; i < 25; i++) write(f.source, `template/many/file-${i}.txt`, `File ${i}\n`);
    f.commit(f.source);
    f.release(NEXT);
    const log = join(f.root, "git-calls.log");
    const bin = join(f.root, "bin");
    mkdirSync(bin);
    const real = Bun.which("git") as string;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const cache = new ReleaseCache(f.vault);
    const path = process.env["PATH"];
    try {
      const commit = cache.fetch(f.source, NEXT, true);
      process.env["PATH"] = `${bin}:${path}`;
      const files = cache.files(commit, ["template"]);
      expect(files.size).toBe(28);
      const calls = readFileSync(log, "utf8").trim().split("\n");
      expect(calls).toEqual([`ls-tree -r -z ${commit} -- template`, "cat-file --batch"]);
    } finally {
      if (path === undefined) delete process.env["PATH"];
      else process.env["PATH"] = path;
      cache.close();
    }
  },
);

test("release files keep the same refusals: symlinks, submodules, unsafe paths, case collisions, a bad commit", () => {
  const refused: [string, [string, string][], string][] = [
    ["a symlink", [["120000", "template/link"]], "unsupported file, symlink or submodule"],
    ["a submodule", [["160000", "template/sub"]], "unsupported file, symlink or submodule"],
    ["a reserved name", [["100644", "template/aux.txt"]], "A path is unsafe or unsupported"],
    ["a space in a name", [["100644", "template/bad name.txt"]], "A path is unsafe or unsupported"],
    [
      "paths that differ by case",
      [
        ["100644", "template/Same.txt"],
        ["100644", "template/same.txt"],
      ],
      "case-colliding paths",
    ],
  ];
  for (const [label, entries, message] of refused) {
    const f = evolutionFixture();
    releaseWithEntries(f, entries);
    const cache = new ReleaseCache(f.vault);
    try {
      const commit = cache.fetch(f.source, NEXT, true);
      expect(() => cache.files(commit, ["template"]), label).toThrow(message);
    } finally {
      cache.close();
    }
  }
  const f = evolutionFixture();
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => cache.files("HEAD", ["template"])).toThrow("Invalid release commit.");
  } finally {
    cache.close();
  }
});

/** A commit in the cache whose root tree holds `evil.txt` (a file entry) naming `oid`, whatever that object is. */
function commitNaming(cache: ReleaseCache, oid: string): string {
  const entry = Buffer.concat([Buffer.from("100644 evil.txt\0"), Buffer.from(oid, "hex")]);
  const tree = Buffer.from(isolatedGit(cache.repo, ["hash-object", "-w", "-t", "tree", "--stdin"], entry).stdout)
    .toString()
    .trim();
  const identity = ["-c", "user.name=Lares Test", "-c", "user.email=test@example.invalid"];
  return cache
    .git([...identity, "commit-tree", tree, "-m", "Names an object"])
    .toString()
    .trim();
}

test("a tree entry whose object is missing or is not a blob is refused", () => {
  const f = evolutionFixture();
  const cache = new ReleaseCache(f.vault);
  try {
    const emptyTree = Buffer.from(isolatedGit(cache.repo, ["hash-object", "-w", "-t", "tree", "--stdin"], "").stdout)
      .toString()
      .trim();
    expect(emptyTree).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    expect(() => cache.files(commitNaming(cache, "1".repeat(40)), ["evil.txt"])).toThrow("missing object");
    expect(() => cache.files(commitNaming(cache, emptyTree), ["evil.txt"])).toThrow("object is not a blob");
  } finally {
    cache.close();
  }
});

test("batch output is split by the declared sizes, whatever the content looks like", () => {
  const tricky = `${B} blob 1\nx\n`; // content that imitates the next record
  const out = Buffer.concat([
    record(A, Buffer.from([0, 0x0a, 0xff, 0, 0x0a])),
    record(B, tricky),
    record(A, ""),
    record(B, "last"),
  ]);
  const blobs = parseBlobBatch(out, [A, B, A, B]);
  expect(blobs.map((blob) => blob.toString("latin1"))).toEqual(["\0\n\u00ff\0\n", tricky, "", "last"]);
  expect(parseBlobBatch(Buffer.alloc(0), [])).toEqual([]);
});

test("batch output that does not match the request is refused", () => {
  const good = record(A, "abc");
  const refusals: [string, Buffer, string][] = [
    ["another object's record", record(B, "abc"), "object ID mismatch"],
    ["a tree", record(A, "abc", "tree"), "object is not a blob"],
    ["a commit", record(A, "abc", "commit"), "object is not a blob"],
    ["a missing object", Buffer.from(`${A} missing\n`), "missing object"],
    ["an ambiguous name", Buffer.from(`${A} ambiguous\n`), "missing object"],
    ["no output", Buffer.alloc(0), "truncated output"],
    ["a header without its newline", Buffer.from(`${A} blob 3`), "truncated output"],
    ["a malformed header", Buffer.from(`${A.toUpperCase()} blob 3\nabc\n`), "unexpected header"],
    ["a non-numeric size", Buffer.from(`${A} blob x\nabc\n`), "unexpected header"],
    ["a size with a leading zero", Buffer.from(`${A} blob 03\nabc\n`), "unexpected header"],
    ["a negative size", Buffer.from(`${A} blob -3\nabc\n`), "unexpected header"],
    ["an enormous size", Buffer.from(`${A} blob 99999999999999999\nabc\n`), "unexpected header"],
    ["a size beyond the output", Buffer.from(`${A} blob 99\nabc\n`), "truncated content"],
    ["content cut before its newline", good.subarray(0, good.length - 1), "truncated content"],
    ["a size smaller than the content", record(A, "abc", "blob", 2), "content size mismatch"],
    [
      "a size larger than the content",
      Buffer.concat([record(A, "abc", "blob", 4), Buffer.from("x\n")]),
      "content size mismatch",
    ],
    ["output left over", Buffer.concat([good, Buffer.from("extra")]), "unexpected trailing output"],
    ["an unrequested second record", Buffer.concat([good, record(B, "abc")]), "unexpected trailing output"],
  ];
  for (const [label, output, message] of refusals) expect(() => parseBlobBatch(output, [A]), label).toThrow(message);
  expect(() => parseBlobBatch(good, [A, B]), "a missing second record").toThrow("truncated output");
});
