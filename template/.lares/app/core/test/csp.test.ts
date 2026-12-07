import { expect, test } from "bun:test";
import { compileJsonSchema } from "../src/json-schema.ts";
import { buildSnapshot } from "../src/snapshot.ts";
import { parseResourceDescriptor } from "../src/table-schema.ts";
import { vaultPath } from "../src/vault-path.ts";

/**
 * Permanent guard for ADR 0016: core must work under a CSP without 'unsafe-eval'.
 * Runtime code generation (Function constructor, eval) is replaced with throwing stubs while
 * core compiles and validates schemas. A validator upgrade that generates code fails here.
 */
function withCodeGenerationBlocked<T>(run: () => T): T {
  const g = globalThis as { Function: FunctionConstructor; eval: typeof eval };
  const realFunction = g.Function;
  const realEval = g.eval;
  const realConstructor = Object.getOwnPropertyDescriptor(realFunction.prototype, "constructor");
  const deny = () => {
    throw new Error("CSP: runtime code generation is blocked");
  };
  const blocked = new Proxy(realFunction, { construct: deny, apply: deny });
  g.Function = blocked;
  g.eval = deny as typeof eval;
  Object.defineProperty(realFunction.prototype, "constructor", { value: blocked, configurable: true, writable: true });
  try {
    return run();
  } finally {
    g.Function = realFunction;
    g.eval = realEval;
    if (realConstructor !== undefined) Object.defineProperty(realFunction.prototype, "constructor", realConstructor);
  }
}

test("the stub really blocks code generation", () => {
  expect(() => withCodeGenerationBlocked(() => new Function("return 1"))).toThrow("CSP");
});

test("schema compilation and validation never generate code", () => {
  withCodeGenerationBlocked(() => {
    const compiled = compileJsonSchema({
      type: "object",
      required: ["date"],
      properties: {
        date: { type: "string", format: "date" },
        status: { enum: ["open"] },
        id: { pattern: "^L-[0-9]+$" },
      },
    });
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      expect(compiled.schema.validate({ date: "2026-01-01", status: "open", id: "L-1" })).toEqual([]);
      expect(compiled.schema.validate({ date: "2026-02-30" }).length).toBeGreaterThan(0);
    }
    expect(
      parseResourceDescriptor({ name: "a.b", path: "x.csv", schema: { fields: [{ name: "id", type: "string" }] } })
        .problems,
    ).toEqual([]);
    const files = new Map([
      [
        vaultPath(".lares/schemas/registries/r.schema.json"),
        '{"type":"object","required":["id"],"properties":{"id":{"type":"string"}}}',
      ],
      [vaultPath("r.md"), "---\ntype: registry\nschema: r\n---\n| id |\n|---|\n| x |\n"],
    ]);
    expect(buildSnapshot(files).issues.filter((i) => i.severity === "error")).toEqual([]);
  });
});
