import { describe, expect, test } from "bun:test";
import { compareVersions, planModuleInstall, satisfies } from "../src/index.ts";

const SCHEMA = {
  type: "object",
  required: ["name", "version", "lares", "description", "provides"],
  properties: { name: { type: "string" }, version: { type: "string" }, provides: { type: "object" } },
};

const YAML = (provides = "datasets: [things]") =>
  `name: demo-mod\nversion: 0.1.0\nlares: ">=0.0.0 <0.1.0"\ndescription: Test module.\nprovides:\n  ${provides}\n`;
const DATASET = (name = "demo-mod.things", path = "areas/demo-mod/things.csv") =>
  JSON.stringify({ name, path, schema: { fields: [{ name: "id", type: "string" }] } });

function plan(files: Record<string, string>, existing: string[] = []) {
  return planModuleInstall(new Map(Object.entries(files)), SCHEMA, new Set(existing));
}

describe("planModuleInstall", () => {
  test("maps the package layout into the vault", () => {
    const result = plan({
      "module.yaml": YAML(),
      "README.md": "# demo",
      "AGENTS.md": "# area",
      "schemas/datasets/things.resource.json": DATASET(),
      "scaffold/things.csv": "id\n",
    });
    if (!result.ok) throw new Error(result.problems.join());
    expect(result.plan.files.map((f) => [f.path as string, f.kind])).toEqual([
      ["areas/demo-mod/AGENTS.md", "framework"] as const,
      [".lares/modules/demo-mod/README.md", "framework"],
      [".lares/modules/demo-mod/module.yaml", "framework"],
      ["areas/demo-mod/things.csv", "scaffold"],
      [".lares/schemas/datasets/demo-mod.things.resource.json", "framework"],
    ]);
  });

  test("never overwrites existing scaffold files", () => {
    const result = plan(
      { "module.yaml": YAML(), "schemas/datasets/things.resource.json": DATASET(), "scaffold/things.csv": "id\n" },
      ["areas/demo-mod/things.csv"],
    );
    expect(result.ok && result.plan.kept).toEqual(["areas/demo-mod/things.csv"] as never);
  });

  test("rejects wrong names, paths outside the area, unknown layout and provides drift", () => {
    const problems = (files: Record<string, string>) => {
      const r = plan(files);
      return r.ok ? [] : r.problems;
    };
    expect(
      problems({ "module.yaml": YAML(), "schemas/datasets/things.resource.json": DATASET("other.things") })[0],
    ).toContain('name must be "demo-mod.things"');
    expect(
      problems({ "module.yaml": YAML(), "schemas/datasets/things.resource.json": DATASET(undefined, "loops.csv") })[0],
    ).toContain("path must be inside areas/demo-mod/");
    expect(
      problems({
        "module.yaml": YAML(),
        "schemas/datasets/things.resource.json": DATASET(),
        "skills/x/SKILL.md": "",
      })[0],
    ).toContain("not part of the supported module layout");
    expect(
      problems({
        "module.yaml": YAML("datasets: [things, more]"),
        "schemas/datasets/things.resource.json": DATASET(),
      })[0],
    ).toContain('lists "more"');
    expect(
      problems({ "module.yaml": YAML("datasets: []"), "schemas/datasets/things.resource.json": DATASET() })[0],
    ).toContain("not listed in provides");
    expect(problems({ "README.md": "" })).toEqual(["module.yaml is missing"]);
  });
});

describe("semver", () => {
  test("compares versions, with prereleases before releases", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0", "1.0.0")).toBeNull();
  });

  test("ranges need every comparator to hold", () => {
    expect(satisfies("0.0.5", ">=0.0.0 <0.1.0")).toBe(true);
    expect(satisfies("0.1.0", ">=0.0.0 <0.1.0")).toBe(false);
    expect(satisfies("0.1.0", "0.1.0")).toBe(true);
    expect(satisfies("0.1.0", "~0.1")).toBeNull();
  });
});
