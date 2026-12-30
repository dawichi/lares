/**
 * Property tests for core's parsers and paths (LARES-003). Upstream only: fast-check is a repository dependency and
 * vaults don't install it.
 */
import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parseCsv } from "../template/.lares/app/core/src/csv.ts";
import { compareDecimal, parseDecimal } from "../template/.lares/app/core/src/decimal.ts";
import { parseMarkdown } from "../template/.lares/app/core/src/frontmatter.ts";
import { parseFirstTable } from "../template/.lares/app/core/src/registry-table.ts";
import { toVaultPath, vaultPath } from "../template/.lares/app/core/src/vault-path.ts";

function serialize(records: string[][]): string {
  const quote = (field: string) => (/[",\n]/.test(field) || field === "" ? `"${field.replaceAll('"', '""')}"` : field);
  return `${records.map((r) => r.map(quote).join(",")).join("\n")}\n`;
}

function dec(text: string) {
  const value = parseDecimal(text);
  if (value === null) throw new Error(`not a decimal: ${text}`);
  return value;
}

describe("parseCsv", () => {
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

describe("parseMarkdown", () => {
  test("property: never throws", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        parseMarkdown(vaultPath("areas/home/status.md"), `---\n${text}\n---\n`);
        parseMarkdown(vaultPath("areas/home/status.md"), text);
      }),
    );
  });
});

describe("parseFirstTable", () => {
  test("property: never throws", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("|", "-", ":", "a", " ", "\n", "\\", "`") }), (text) => {
        parseFirstTable(vaultPath("loops.md"), text);
      }),
    );
  });
});

describe("decimal", () => {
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

describe("toVaultPath", () => {
  test("property: the same segments give the same path in both styles", () => {
    const segment = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
    fc.assert(
      fc.property(fc.array(segment, { minLength: 1, maxLength: 6 }), (segments) => {
        expect(toVaultPath(segments.join("/"), "posix")).toEqual(toVaultPath(segments.join("\\"), "win32"));
      }),
    );
  });

  test("property: a result never escapes or starts with a separator", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("a", ".", "/", "\\", ":", "C") }), (raw) => {
        for (const style of ["posix", "win32"] as const) {
          const result = toVaultPath(raw, style);
          if (result.ok) {
            expect(result.path.startsWith("/")).toBe(false);
            expect(result.path.split("/")).not.toContain("..");
            expect(result.path.split("/")).not.toContain("");
          }
        }
      }),
    );
  });
});
