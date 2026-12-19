/** Optional `icon` and `color` on an area's status.md (v0.4.7): an unknown value is a warning, nothing else is relaxed. */
import { describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath } from "../src/index.ts";

const STATUS_SCHEMA = await Bun.file(new URL("../../../schemas/types/status.schema.json", import.meta.url)).text();

const status = (extra: string, area = "car") =>
  `---\ntype: status\narea: ${area}\nupdated: 2026-12-01\nsummary: Fine.\n${extra}---\n\n# ${area}\n`;

function issuesOf(statusPath: string, text: string, schema = STATUS_SCHEMA) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, schema],
    [statusPath as VaultPath, text],
  ]);
  return buildSnapshot(files).issues.filter((i) => i.code === "note.schema-violation");
}

describe("area status icon and color", () => {
  test("listed values and no identity at all are valid", () => {
    expect(issuesOf("areas/car/status.md", status("icon: piggy-bank\ncolor: teal\n"))).toEqual([]);
    expect(issuesOf("areas/car/status.md", status(""))).toEqual([]);
  });

  test("an unknown icon or color is a warning on that field, not an error", () => {
    const issues = issuesOf("areas/car/status.md", status("icon: rocket\ncolor: pink\n"));
    expect(issues.map((i) => [i.severity, i.field])).toEqual([
      ["warning", "icon"],
      ["warning", "color"],
    ]);
    expect(issues[0]?.message).toContain("without an icon");
    expect(issues[1]?.message).toContain("default text color");
    expect(issues.every((i) => i.code === "note.schema-violation" && !i.message.includes("required"))).toBe(true);
  });

  test("other violations in the same note stay errors", () => {
    const issues = issuesOf(
      "areas/car/status.md",
      status("icon: rocket\nupdated: soon\n").replace("updated: 2026-12-01\n", ""),
    );
    expect(issues.find((i) => i.field === "icon")?.severity).toBe("warning");
    expect(issues.find((i) => i.field === "updated")?.severity).toBe("error");
    const wrongType = issuesOf("areas/car/status.md", status("icon: 3\n"));
    expect(wrongType.length).toBeGreaterThan(0);
    expect(wrongType.every((i) => i.severity === "error")).toBe(true);
  });

  test("the relaxation is only for an area's status note", () => {
    const stray = issuesOf("knowledge/status.md", status("icon: rocket\n"));
    expect(stray.map((i) => i.severity)).toEqual(["error"]);
  });

  test("a custom schema's own violations on other fields stay errors", () => {
    const strict = JSON.stringify({
      ...JSON.parse(STATUS_SCHEMA),
      properties: { ...JSON.parse(STATUS_SCHEMA).properties, goal: { type: "string", enum: ["save"] } },
    });
    const issues = issuesOf("areas/car/status.md", status("goal: spend\nicon: rocket\n"), strict);
    expect(issues.find((i) => i.field === "goal")?.severity).toBe("error");
    expect(issues.find((i) => i.field === "icon")?.severity).toBe("warning");
  });
});

test("a vault's own stricter accent palette still blocks invalid values", () => {
  const schema = JSON.parse(STATUS_SCHEMA);
  schema.properties.color.enum = ["blue", "green"];
  const issues = issuesOf("areas/car/status.md", status("color: rose\n"), JSON.stringify(schema));
  expect(issues.map((i) => i.severity)).toEqual(["error"]);
});
