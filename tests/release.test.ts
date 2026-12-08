import { afterEach, expect, test } from "bun:test";
import { ReleaseCache } from "../template/.lares/app/cli/src/release.ts";
import { cleanupEvolutionFixtures, evolutionFixture, NEXT, OLD } from "./evolution-fixture.ts";

afterEach(cleanupEvolutionFixtures);

test("a lightweight tag resolves to the commit but cannot authorize a target", () => {
  const f = evolutionFixture();
  const signer = f.signer("current");
  const cache = new ReleaseCache(f.vault);
  try {
    expect(cache.fetch(f.source, OLD, true)).toBe(f.baseCommit);
    expect(() => cache.verify(OLD, signer.pin)).toThrow("cat-file");
  } finally {
    cache.close();
  }
});

test("a valid signature cannot authorize an alias with a different tag name", () => {
  const f = evolutionFixture();
  const signer = f.signer("current");
  f.sign(NEXT, signer.key);
  const alias = "v1.2.0";
  const object = f.git(f.source, "rev-parse", `refs/tags/${NEXT}`);
  f.git(f.source, "update-ref", `refs/tags/${alias}`, object);
  const cache = new ReleaseCache(f.vault);
  try {
    expect(cache.fetch(f.source, NEXT, true)).toBe(f.baseCommit);
    expect(() => cache.verify(NEXT, signer.pin)).not.toThrow();
    expect(cache.fetch(f.source, alias, true)).toBe(f.baseCommit);
    expect(() => cache.verify(alias, signer.pin)).toThrow("naming this release");
  } finally {
    cache.close();
  }
});

test("a signed tag pointing to a tree cannot resolve or verify as a release commit", () => {
  const f = evolutionFixture();
  const signer = f.signer("current");
  f.sign(NEXT, signer.key, "HEAD^{tree}");
  const cache = new ReleaseCache(f.vault);
  try {
    expect(() => cache.fetch(f.source, NEXT, true)).toThrow("rev-parse");
    expect(() => cache.verify(NEXT, signer.pin)).toThrow("SSH-signed annotated tag naming this release");
  } finally {
    cache.close();
  }
});

test("an SSH signature from an unlisted key is rejected", () => {
  const f = evolutionFixture();
  const current = f.signer("current");
  const other = f.signer("other");
  f.sign(NEXT, other.key);
  const cache = new ReleaseCache(f.vault);
  try {
    cache.fetch(f.source, NEXT, true);
    expect(() => cache.verify(NEXT, current.pin)).toThrow("does not match the authorized signers");
    expect(() => cache.verify(NEXT, other.pin)).not.toThrow();
  } finally {
    cache.close();
  }
});
