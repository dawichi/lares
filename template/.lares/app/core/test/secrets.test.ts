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
