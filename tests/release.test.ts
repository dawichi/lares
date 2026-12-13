/** Release tags without signatures (ADR 0021): a named annotated tag, pinned to the commit that was reviewed. */
import { afterEach, expect, test } from "bun:test";
import { ReleaseCache } from "../template/.lares/app/cli/src/release.ts";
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
