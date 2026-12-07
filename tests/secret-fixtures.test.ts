import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { scanText } from "../template/.lares/app/core/src/index.ts";
import { FIXTURES } from "./helpers.ts";

interface Case {
  name: string;
  text: string;
  path?: string;
  rules?: string[];
}

const load = async (name: string) =>
  ((await Bun.file(join(FIXTURES, "secrets", name)).json()) as { cases: Case[] }).cases;
const scan = (c: Case) => scanText(c.path ?? "notes/example.md", c.text.replaceAll("%%", ""));

describe("fixtures/secrets/true-positives.json", async () => {
  for (const c of await load("true-positives.json")) {
    test(c.name, () => expect(scan(c).map((f) => f.rule)).toEqual(c.rules as never));
  }
});

describe("fixtures/secrets/false-positives.json", async () => {
  for (const c of await load("false-positives.json")) {
    test(c.name, () => expect(scan(c)).toEqual([]));
  }
});

test("findings never contain the secret", async () => {
  for (const c of await load("true-positives.json")) {
    const text = c.text.replaceAll("%%", "");
    for (const finding of scan(c)) {
      expect(finding.hint.length).toBeLessThan(30);
      expect(text.includes(finding.hint.replace(/•.*$/, "") + "x".repeat(20))).toBe(false);
    }
  }
});
