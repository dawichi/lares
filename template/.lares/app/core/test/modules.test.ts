import { describe, expect, test } from "bun:test";
import { buildSnapshot, moduleOf, type VaultPath, vaultPath } from "../src/index.ts";

const MODULE_SCHEMA = JSON.stringify({
  type: "object",
  required: ["name", "version"],
  properties: { name: { type: "string" }, version: { type: "string" }, depends: { type: "array" } },
});

function resource(name: string, fk?: string): string {
  return JSON.stringify({
    name,
    path: `areas/${name.replace(".", "/")}.csv`,
    schema: {
      fields: [
        { name: "id", type: "string" },
        { name: "ref", type: "string" },
      ],
      primaryKey: ["id"],
      foreignKeys: fk === undefined ? [] : [{ fields: ["ref"], reference: { resource: fk, fields: ["id"] } }],
    },
  });
}

function vault(extra: Record<string, string>): Map<VaultPath, string> {
  const files: Record<string, string> = {
    ".lares/schemas/framework/module.schema.json": MODULE_SCHEMA,
    ".lares/schemas/datasets/a.items.resource.json": resource("a.items"),
    ".lares/schemas/datasets/a.links.resource.json": resource("a.links", "a.items"),
    ".lares/schemas/datasets/b.refs.resource.json": resource("b.refs", "a.items"),
    "areas/a/items.csv": "id,ref\n1,\n",
    "areas/a/links.csv": "id,ref\nx,1\n",
    "areas/b/refs.csv": "id,ref\ny,1\n",
    ...extra,
  };
  return new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t]));
}

const codes = (files: Map<VaultPath, string>) =>
  buildSnapshot(files)
    .issues.filter((i) => i.severity === "error")
    .map((i) => `${i.code} ${i.path}${i.field !== undefined ? ` ${i.field}` : ""}`);

describe("cross-module foreign keys (Q-004)", () => {
  test("same-module references need no declaration", () => {
    expect(codes(vault({ ".lares/modules/b/module.yaml": "name: b\nversion: 0.1.0\ndepends: [a]\n" }))).toEqual([]);
  });

  test("a module without module.yaml cannot reference another module", () => {
    expect(codes(vault({}))).toEqual(["schema.undeclared-dependency .lares/schemas/datasets/b.refs.resource.json ref"]);
  });

  test("depends must name the target module", () => {
    expect(codes(vault({ ".lares/modules/b/module.yaml": "name: b\nversion: 0.1.0\ndepends: [c]\n" }))).toEqual([
      "schema.undeclared-dependency .lares/schemas/datasets/b.refs.resource.json ref",
    ]);
  });

  test("an invalid module.yaml is reported and ignored", () => {
    expect(codes(vault({ ".lares/modules/b/module.yaml": "name: b\ndepends: [a]\n" }))).toEqual([
      "framework.module-invalid .lares/modules/b/module.yaml version",
      "schema.undeclared-dependency .lares/schemas/datasets/b.refs.resource.json ref",
    ]);
    expect(codes(vault({ ".lares/modules/b/module.yaml": "name: [b\n" }))[0]).toStartWith(
      "framework.module-invalid .lares/modules/b/module.yaml",
    );
  });

  test("the snapshot exposes declared dependencies", () => {
    const snapshot = buildSnapshot(
      vault({ ".lares/modules/b/module.yaml": "name: b\nversion: 0.1.0\ndepends: [a]\n" }),
    );
    expect([...(snapshot.modules.get("b")?.depends ?? [])]).toEqual(["a"]);
  });

  test("moduleOf takes the prefix before the first dot", () => {
    expect(moduleOf("finance-ledger.transactions")).toBe("finance-ledger");
  });
});
