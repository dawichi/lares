import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parseCsv, readCsvTable } from "../src/csv.ts";
import { vaultPath } from "../src/vault-path.ts";

const P = vaultPath("areas/x/data/t.csv");

function serialize(records: string[][]): string {
  const quote = (field: string) => (/[",\n]/.test(field) || field === "" ? `"${field.replaceAll('"', '""')}"` : field);
  return `${records.map((r) => r.map(quote).join(",")).join("\n")}\n`;
}

describe("parseCsv", () => {
  test("parses quotes, doubled quotes, commas and newlines inside quotes", () => {
    const result = parseCsv('a,b\n"x, y","say ""hi"""\n"multi\nline",z\n');
    expect(result).toEqual({
      ok: true,
      records: [
        { line: 1, fields: ["a", "b"] },
        { line: 2, fields: ["x, y", 'say "hi"'] },
        { line: 3, fields: ["multi\nline", "z"] },
      ],
    });
  });

  test("normalizes CRLF and BOM; skips blank lines but keeps quoted empty fields", () => {
    const result = parseCsv('\uFEFFa,b\r\n1,2\r\n\r\n""\r\n');
    expect(result).toEqual({
      ok: true,
      records: [
        { line: 1, fields: ["a", "b"] },
        { line: 2, fields: ["1", "2"] },
        { line: 4, fields: [""] },
      ],
    });
  });

  test("keeps trailing empty fields", () => {
    expect(parseCsv("a,b,c\n1,,\n")).toEqual({
      ok: true,
      records: [
        { line: 1, fields: ["a", "b", "c"] },
        { line: 2, fields: ["1", "", ""] },
      ],
    });
  });

  test("reports malformed input with the line where the record starts", () => {
    expect(parseCsv('a,b\n"unclosed,1\n2,3\n')).toMatchObject({ ok: false, line: 2 });
    expect(parseCsv('a,b\n"x"y,1\n')).toMatchObject({ ok: false, line: 2 });
    expect(parseCsv('a,b\nab"c,1\n')).toMatchObject({ ok: false, line: 2 });
  });

  test("property: serialize → parse round-trips arbitrary records", () => {
    const field = fc.string({ unit: fc.constantFrom("a", "b", ",", '"', "\n", " ", "é") });
    fc.assert(
      fc.property(
        fc.array(fc.array(field, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 8 }),
        (records) => {
          const result = parseCsv(serialize(records));
          expect(result.ok).toBe(true);
          if (result.ok) expect(result.records.map((r) => r.fields)).toEqual(records);
        },
      ),
    );
  });

  test("property: never throws on arbitrary input", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        parseCsv(text);
      }),
    );
  });
});

describe("readCsvTable", () => {
  test("keys values by header, treats empty fields as absent, skips ragged records", () => {
    const { table, issues } = readCsvTable(P, "id,name,kind\npc,,computer\nbad,row\n");
    expect(table?.rows).toEqual([{ line: 2, values: { id: "pc", kind: "computer" } }]);
    expect(issues.map((i) => [i.code, i.line])).toEqual([["csv.ragged-row", 3]]);
  });

  test("malformed and empty CSVs produce csv.malformed and no table", () => {
    expect(readCsvTable(P, 'id\n"x\n').issues.map((i) => [i.code, i.line])).toEqual([["csv.malformed", 2]]);
    expect(readCsvTable(P, "").issues.map((i) => i.code)).toEqual(["csv.malformed"]);
  });

  test("duplicate header names are reported", () => {
    expect(readCsvTable(P, "id,id\n1,2\n").issues.map((i) => i.code)).toEqual(["csv.duplicate-column"]);
  });
});
