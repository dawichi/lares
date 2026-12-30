/** The dashboard's settings rules in web mode against the shared cases (same JSON as the Rust crate). */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkSettings } from "../template/.lares/app/cli/src/serve/settings.ts";
import { HIDEABLE_PAGES } from "../template/.lares/app/core/src/index.ts";
import { FIXTURES } from "./helpers.ts";

const SUITE = join(FIXTURES, "conformance/settings.json");

describe("settings rules", () => {
  test("every shared case gives the Rust answer", () => {
    const suite = JSON.parse(readFileSync(SUITE, "utf8")) as {
      cases: { name: string; text?: string; repeat?: number; repeatSegment?: number; ok: boolean }[];
    };
    const failures = suite.cases.filter((c) => {
      const text =
        c.repeat !== undefined
          ? `{${Array.from({ length: c.repeat }, (_, i) => `"k${i}":"v"`).join(",")}}`
          : c.repeatSegment !== undefined
            ? `{"b.0123456789abcdef.start":"areas/${"a".repeat(c.repeatSegment)}"}`
            : (c.text ?? "");
      return checkSettings(text).ok !== c.ok;
    });
    expect(failures.map((c) => c.name)).toEqual([]);
    expect(suite.cases.length).toBeGreaterThan(40);
  });

  test("per-brain keys: the shared cases cover every hideable page", () => {
    const suite = JSON.parse(readFileSync(SUITE, "utf8")) as { cases: { name: string; text?: string }[] };
    const all = suite.cases.find((c) => c.name === "every hideable page");
    expect(all?.text).toBe(`{"b.0123456789abcdef.hide":"${HIDEABLE_PAGES.join(",")}"}`);
  });
});
