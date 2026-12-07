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

  test("installs skills as <module>-<skill> and fills scaffold placeholders", () => {
    const result = planModuleInstall(
      new Map(
        Object.entries({
          "module.yaml": YAML(),
          "schemas/datasets/things.resource.json": DATASET(),
          "skills/log/SKILL.md": "---\nname: demo-mod-log\ndescription: Log a thing.\n---\nBody",
          "skills/log/reference.md": "ref",
          "scaffold/status.md": "updated: {{install-date}} {{unknown}}",
        }),
      ),
      SCHEMA,
      new Set(),
      "upstream",
      { "install-date": "2026-12-07" },
    );
    if (!result.ok) throw new Error(result.problems.join());
    const byPath = new Map(result.plan.files.map((f) => [f.path as string, f]));
    expect(byPath.get(".lares/skills/demo-mod-log/SKILL.md")?.kind).toBe("framework");
    expect(byPath.has(".lares/skills/demo-mod-log/reference.md")).toBe(true);
    expect(byPath.get("areas/demo-mod/status.md")?.text).toBe("updated: 2026-12-07 {{unknown}}");
  });

  test("a skill must name itself <module>-<skill> and have a SKILL.md", () => {
    const r1 = plan({
      "module.yaml": YAML(),
      "schemas/datasets/things.resource.json": DATASET(),
      "skills/log/SKILL.md": "---\nname: log\n---\n",
    });
    expect(r1.ok ? [] : r1.problems).toEqual([
      'skills/log/SKILL.md: frontmatter name must be "demo-mod-log" (got log)',
    ]);
    const r2 = plan({
      "module.yaml": YAML(),
      "schemas/datasets/things.resource.json": DATASET(),
      "skills/log/notes.md": "x",
    });
    expect(r2.ok ? [] : r2.problems).toEqual(["skills/log: SKILL.md is missing"]);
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
        "views/x.view.yaml": "",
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
