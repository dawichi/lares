import { expect, test } from "bun:test";
import { rulesForPath, scanLines, scanText } from "../src/index.ts";

// Values are assembled at runtime so that this file never contains a token verbatim.
const AWS_KEY = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
const IBAN = "DE44500105175407324931";

test("findings carry line, column and a redacted hint", () => {
  const findings = scanText("notes/a.md", `first line\nrent: ${IBAN}\n`);
  expect(findings).toEqual([
    { rule: "secret.iban", path: "notes/a.md", line: 2, column: 7, hint: "DE•• (22 characters)" },
  ]);
});

test("password hints reveal no characters", () => {
  expect(scanText("notes/a.md", "password: hunter22")[0]?.hint).toBe("•• (8 characters)");
});

test("scanLines keeps the caller's line numbers (diff hunks)", () => {
  expect(scanLines("notes/a.md", [{ line: 40, text: `key ${AWS_KEY}` }]).map((f) => [f.rule, f.line])).toEqual([
    ["secret.token", 40],
  ]);
});

test("rule scope by path", () => {
  expect(rulesForPath(".lares/app/cli/src/x.ts")).toEqual([]);
  expect(rulesForPath("sources/demo-bank/x.csv")).toEqual(["secret.private-key", "secret.token"]);
  expect(rulesForPath("areas/x.md")).toHaveLength(5);
  expect(scanText("sources/demo-bank/x.csv", IBAN)).toEqual([]);
});

test("CRLF text is scanned line by line", () => {
  expect(scanText("a.md", `x\r\n${IBAN}\r\n`)[0]?.line).toBe(2);
});

// Fictional, issuer-format test numbers (Luhn-valid) only.
const VISA = "4111 1111 1111 1111";
const AMEX = "3782 822463 10005";

test("a card next to another digit group is still found", () => {
  const cases = [
    `ref 12 ${VISA}`,
    `${VISA} 2029`,
    `card 07 ${VISA} 12 29`,
    `${AMEX} 1234`,
    "4111-1111-1111-1111-0425",
    `tel 600 ${VISA}`,
  ];
  for (const text of cases) {
    expect({ text, rules: scanText("notes/a.md", text).map((f) => f.rule) }).toEqual({
      text,
      rules: ["secret.card-number"],
    });
  }
  const [found] = scanText("notes/a.md", `ref 12 ${VISA}`);
  expect([found?.column, found?.hint]).toEqual([8, "41•• (16 characters)"]);
});

test("digit groups that only add up to a card are not one", () => {
  for (const text of [
    "id 941111111111111111",
    "order 4111111111111111111111",
    "+34 600 123 456 789 012",
    "2026-01-15 2026-02-15 2026-03-15",
    "1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6",
  ]) {
    expect({ text, findings: scanText("notes/a.md", text) }).toEqual({ text, findings: [] });
  }
});
