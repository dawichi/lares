import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brainScope } from "../template/.lares/app/cli/src/serve/brain-scope.ts";
import { FIXTURES } from "./helpers.ts";

interface Fixture {
  vectors: { platform: string; path: string; scope: string }[];
}

describe("brainScope", () => {
  test("matches shared vectors, including Windows verbatim paths", () => {
    const fixture = JSON.parse(readFileSync(join(FIXTURES, "conformance/brain-scope.json"), "utf8")) as Fixture;
    for (const vector of fixture.vectors) {
      const input =
        vector.platform !== "windows"
          ? vector.path
          : vector.path.startsWith("\\\\")
            ? `\\\\?\\UNC\\${vector.path.slice(2)}`
            : `\\\\?\\${vector.path}`;
      expect(brainScope(input)).toBe(vector.scope);
    }
  });
});
