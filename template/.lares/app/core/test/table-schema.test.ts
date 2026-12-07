import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { isValidDate, isValidDateTime, isValidYearMonth } from "../src/dates.ts";
import { compareDecimal, formatDecimal, parseDecimal } from "../src/decimal.ts";
import {
  type CellValue,
  castValue,
  checkConstraints,
  type FieldType,
  parseResourceDescriptor,
} from "../src/table-schema.ts";

function dec(text: string) {
  const value = parseDecimal(text);
  if (value === null) throw new Error(`not a decimal: ${text}`);
  return value;
}

function cast(type: FieldType, raw: string): CellValue {
  const value = castValue(type, raw);
  if (value === null) throw new Error(`not a ${type}: ${raw}`);
  return value;
}

describe("decimal", () => {
  test("normalizes and compares exactly", () => {
    expect(formatDecimal(dec("0010.500"))).toBe("10.5");
    expect(formatDecimal(dec("-0.00"))).toBe("0");
    expect(compareDecimal(dec("0.1"), dec("0.10"))).toBe(0);
    expect(compareDecimal(dec("-2"), dec("-10"))).toBe(1);
    expect(compareDecimal(dec("19.99"), dec("20"))).toBe(-1);
    for (const bad of ["", ".", "1e3", "NaN", "1,5", "--1", " 1"]) expect(parseDecimal(bad)).toBeNull();
  });

  test("equal negative values compare as +0, never -0", () => {
    expect(Object.is(compareDecimal(dec("-1.50"), dec("-1.5")), 0)).toBe(true);
  });

  test("property: comparison agrees with integer comparison on cents", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        (a, b) => {
          const fmt = (n: number) =>
            `${n < 0 ? "-" : ""}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, "0")}`;
          expect(compareDecimal(dec(fmt(a)), dec(fmt(b)))).toBe(Math.sign(a - b));
        },
      ),
    );
  });
});

describe("dates", () => {
  test("calendar-aware", () => {
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidDate("2100-02-29")).toBe(false);
    expect(isValidDate("2026-04-31")).toBe(false);
    expect(isValidDate("2026-1-01")).toBe(false);
    expect(isValidDateTime("2026-01-01T23:59:59Z")).toBe(true);
    expect(isValidDateTime("2026-01-01T24:00:00")).toBe(false);
    expect(isValidDateTime("2026-01-01T10:00:00+25:00")).toBe(false);
    expect(isValidYearMonth("2026-13")).toBe(false);
  });
});

describe("castValue and constraints", () => {
  test("types", () => {
    expect(castValue("integer", "12")?.key).toBe("12");
    expect(castValue("integer", "1.5")).toBeNull();
    expect(castValue("number", "free")).toBeNull();
    expect(castValue("boolean", "TRUE")?.key).toBe("true");
    expect(castValue("boolean", "yes")).toBeNull();
    expect(castValue("year", "26")).toBeNull();
  });

  test("enum compares cast values; pattern is anchored; bounds are exact", () => {
    const field = { name: "n", type: "number" as const, constraints: { enum: ["1.0", "2"], minimum: "0.5" } };
    expect(checkConstraints(field, "1", cast("number", "1"))).toEqual([]);
    expect(checkConstraints(field, "3", cast("number", "3"))).toHaveLength(1);
    const pat = { name: "p", type: "string" as const, constraints: { pattern: "[a-z]+" } };
    expect(checkConstraints(pat, "abc1", cast("string", "abc1"))).toHaveLength(1);
    const min = { name: "m", type: "number" as const, constraints: { minimum: 0 } };
    expect(checkConstraints(min, "-0.01", cast("number", "-0.01"))).toHaveLength(1);
    const len = { name: "l", type: "string" as const, constraints: { maxLength: 2 } };
    expect(checkConstraints(len, "éé", cast("string", "éé"))).toEqual([]);
  });
});

describe("parseResourceDescriptor", () => {
  const base = { name: "m.t", path: "a.csv", schema: { fields: [{ name: "id", type: "string" }] } };

  test("accepts the subset and normalizes keys", () => {
    const { resource } = parseResourceDescriptor({ ...base, schema: { ...base.schema, primaryKey: "id" } });
    expect(resource?.schema.primaryKey).toEqual(["id"]);
    expect(resource?.schema.missingValues).toEqual([""]);
  });

  test.each([
    ["unknown top-level key", { ...base, format: "csv" }],
    ["unsupported field type", { ...base, schema: { fields: [{ name: "id", type: "geopoint" }] } }],
    [
      "unsupported constraint",
      { ...base, schema: { fields: [{ name: "id", type: "string", constraints: { jsonSchema: {} } }] } },
    ],
    ["primaryKey not declared", { ...base, schema: { ...base.schema, primaryKey: ["nope"] } }],
    [
      "invalid pattern",
      { ...base, schema: { fields: [{ name: "id", type: "string", constraints: { pattern: "(" } }] } },
    ],
    [
      "bound of wrong type",
      { ...base, schema: { fields: [{ name: "d", type: "date", constraints: { minimum: "soon" } }] } },
    ],
    [
      "duplicate field names",
      {
        ...base,
        schema: {
          fields: [
            { name: "a", type: "string" },
            { name: "a", type: "string" },
          ],
        },
      },
    ],
  ])("rejects %s", (_label, descriptor) => {
    const { resource, problems } = parseResourceDescriptor(descriptor);
    expect(resource).toBeNull();
    expect(problems.length).toBeGreaterThan(0);
  });
});
