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

/**
 * The exact hint of every finding in `true-positives.json`, in order: the first two characters of the value (none for
 * a password assignment, and the header's own first two for a private key) and the value's length, never the rest.
 * The lengths were counted from the fixture text, not read back from the scan. A card number or an IBAN counts its
 * digits and letters without the spaces and dashes of its notation.
 */
const HINTS: Record<string, readonly string[]> = {
  "OpenSSH private key": ["--•• (35 characters)"],
  "RSA private key": ["--•• (31 characters)"],
  "PKCS#8 private key": ["--•• (27 characters)"],
  "PGP private key block": ["--•• (37 characters)"],
  "GitHub classic token": ["gh•• (41 characters)"],
  "GitHub fine-grained token": ["gi•• (93 characters)"],
  "GitLab token": ["gl•• (26 characters)"],
  "Anthropic key": ["sk•• (57 characters)"],
  "OpenAI project key": ["sk•• (47 characters)"],
  "AWS access key id (documentation example)": ["AK•• (20 characters)"],
  "Slack bot token": ["xo•• (56 characters)"],
  "Stripe live secret key": ["sk•• (34 characters)"],
  "Google API key": ["AI•• (39 characters)"],
  "npm token": ["np•• (40 characters)"],
  "JSON Web Token": ["ey•• (69 characters)"],
  "IBAN, compact": ["DE•• (22 characters)"],
  "IBAN, grouped": ["ES•• (24 characters)"],
  "IBAN with letters in the BBAN": ["FR•• (27 characters)"],
  "IBAN in a CSV field": ["NL•• (18 characters)"],
  "Visa test number": ["41•• (16 characters)"],
  "Mastercard test number, dashes": ["55•• (16 characters)"],
  "Amex test number": ["37•• (15 characters)"],
  "Discover test number": ["60•• (16 characters)"],
  "password in frontmatter": ["•• (8 characters)"],
  "password with equals and quotes": ["•• (11 characters)"],
  "api key assignment": ["•• (12 characters)"],
  "client secret with spaces in the key": ["•• (12 characters)"],
  PIN: ["•• (4 characters)"],
  "token rules still apply in sources/": ["AK•• (20 characters)"],
  "two findings on separate lines": ["•• (8 characters)", "DE•• (22 characters)"],
};

describe("findings never contain the secret", async () => {
  const cases = await load("true-positives.json");

  test("every fixture has its exact hints, and the table has no stale entry", () => {
    expect(Object.keys(HINTS).sort()).toEqual(cases.map((c) => c.name).sort());
  });

  for (const c of cases) {
    test(c.name, () => {
      const findings = scan(c);
      expect(findings.map((f) => f.hint)).toEqual([...(HINTS[c.name] ?? [])]);
      const lines = c.text.replaceAll("%%", "").split(/\r\n|\r|\n/);
      for (const finding of findings) {
        // The format: at most two visible characters of the value, then bullets and the length.
        const match = /^(.{0,2})•• \((\d+) characters\)$/u.exec(finding.hint);
        expect(match).not.toBeNull();
        const visible = match?.[1] ?? "";
        // What is shown is the value's own start at the reported position, and a password shows nothing.
        const line = lines[finding.line - 1] ?? "";
        const expected =
          finding.rule === "secret.password-assignment" ? "" : line.slice(finding.column - 1, finding.column + 1);
        expect(visible).toBe(expected);
        // Nothing but the rule, place and hint is reported; the value is in none of them.
        expect(Object.keys(finding).sort()).toEqual(["column", "hint", "line", "path", "rule"]);
      }
    });
  }
});
