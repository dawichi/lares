/** SemVer 2.0.0 precedence (§11) for release tags, module ranges and tool versions. */
import { expect, test } from "bun:test";
import { compareVersions, satisfies } from "../src/index.ts";

test("prerelease identifiers compare one by one, as SemVer 2.0.0 §11 orders them", () => {
  // The spec's own example chain, plus numeric identifiers past 9.
  const chain = [
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta",
    "1.0.0-beta.2",
    "1.0.0-beta.10",
    "1.0.0-beta.11",
    "1.0.0-rc.1",
    "1.0.0",
    "1.0.1",
    "1.10.0",
    "2.0.0",
  ];
  for (let i = 0; i < chain.length; i++)
    for (let j = 0; j < chain.length; j++)
      expect(compareVersions(chain[i] as string, chain[j] as string)).toBe(Math.sign(i - j));
  expect(compareVersions("0.1.0-beta.10", "0.1.0-beta.2")).toBe(1);
  expect(compareVersions("0.1.0-1", "0.1.0-alpha")).toBe(-1); // numbers sort below text
  expect(compareVersions("0.1.0-0", "0.1.0-beta.1")).toBe(-1);
});

test("build metadata is ignored; malformed versions are null", () => {
  expect(compareVersions("1.0.0+build.5", "1.0.0")).toBe(0);
  expect(compareVersions("1.0.0-rc.1+abc", "1.0.0-rc.1")).toBe(0);
  for (const bad of ["1.0", "1.0.0-", "1.0.0-alpha..1", "v1.0.0", "1.0.0-al_pha"])
    expect(compareVersions(bad, "1.0.0")).toBeNull();
});

test("the modules' range covers the 0.1 series and its betas, and nothing of 0.2", () => {
  const range = ">=0.0.0 <0.2.0-0";
  for (const ok of ["0.1.0-beta", "0.1.0-beta.2", "0.1.0-beta.10", "0.1.0", "0.1.7", "0.0.1-e2e"])
    expect(satisfies(ok, range)).toBe(true);
  for (const no of ["0.2.0-beta.1", "0.2.0", "1.0.0"]) expect(satisfies(no, range)).toBe(false);
});
