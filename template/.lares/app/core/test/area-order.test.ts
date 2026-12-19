import { describe, expect, test } from "bun:test";
import { areaOrder, areaOrderIssues, buildSnapshot, orderAreas, type VaultPath } from "../src/index.ts";

const MANIFEST_SCHEMA = await Bun.file(
  new URL("../../../schemas/framework/manifest.schema.json", import.meta.url),
).text();

const item = (name: string, title = name) => ({ name, title });
const names = (list: readonly { name: string }[]) => list.map((a) => a.name);
const paths = (...areas: string[]) => areas.map((a) => `areas/${a}/status.md` as VaultPath);
const manifestWith = (areaOrderValue: unknown) => ({ dashboard: { area_order: areaOrderValue } });

describe("areaOrder", () => {
  test("reads the listed names, ignoring anything else", () => {
    expect(areaOrder(manifestWith(["b", "a"]))).toEqual(["b", "a"]);
    expect(areaOrder(manifestWith(["b", 3, "", null, "a"]))).toEqual(["b", "a"]);
    expect(areaOrder(manifestWith("a"))).toEqual([]);
    expect(areaOrder({ dashboard: [] })).toEqual([]);
    expect(areaOrder({})).toEqual([]);
    expect(areaOrder(null)).toEqual([]);
  });
});

describe("orderAreas", () => {
  const all = [item("work", "Work"), item("car", "The car"), item("home", "Home"), item("fun", "Fun")];

  test("without a list the order is alphabetical by title", () => {
    expect(names(orderAreas(all, []))).toEqual(["fun", "home", "car", "work"]);
  });

  test("listed areas come first, in the listed order, then the rest alphabetically", () => {
    expect(names(orderAreas(all, ["work", "fun"]))).toEqual(["work", "fun", "home", "car"]);
  });

  test("an unknown name is skipped without moving anything", () => {
    expect(names(orderAreas(all, ["ghost", "car"]))).toEqual(["car", "fun", "home", "work"]);
  });

  test("an area missing from the list stays, after the listed ones", () => {
    expect(names(orderAreas(all, ["home"]))).toEqual(["home", "fun", "car", "work"]);
  });

  test("a newly added area appears alphabetically after the listed ones", () => {
    const withNew = [...all, item("art", "Art")];
    expect(names(orderAreas(withNew, ["work", "fun", "home", "car"]))).toEqual(["work", "fun", "home", "car", "art"]);
  });

  test("a name listed twice counts at its first place and nothing is lost or repeated", () => {
    const result = orderAreas(all, ["car", "work", "car", "work"]);
    expect(names(result)).toEqual(["car", "work", "fun", "home"]);
    expect(result).toHaveLength(all.length);
  });

  test("equal titles fall back to the folder name, and the input is not changed", () => {
    const same = [item("b", "Same"), item("a", "Same")];
    expect(names(orderAreas(same, []))).toEqual(["a", "b"]);
    expect(names(same)).toEqual(["b", "a"]);
  });
});

describe("areaOrderIssues", () => {
  test("a clean list and a missing list give no warning", () => {
    expect(areaOrderIssues(manifestWith(["car"]), paths("car", "home"))).toEqual([]);
    expect(areaOrderIssues({}, paths("car"))).toEqual([]);
    expect(areaOrderIssues(null, paths("car"))).toEqual([]);
  });

  test("an unknown area is a warning naming the manifest and the field", () => {
    const [found, ...rest] = areaOrderIssues(manifestWith(["car", "ghost"]), paths("car"));
    expect(rest).toEqual([]);
    expect(found).toMatchObject({
      code: "framework.area-order-unknown",
      severity: "warning",
      path: ".lares/manifest.yaml",
      field: "dashboard.area_order",
    });
  });

  test("a folder without status.md is not an area", () => {
    const files = ["areas/car/notes.md" as VaultPath, "areas/car/deep/status.md" as VaultPath];
    expect(areaOrderIssues(manifestWith(["car"]), files).map((i) => i.code)).toEqual(["framework.area-order-unknown"]);
  });

  test("a repeated name is one duplicate warning per repeat", () => {
    const issues = areaOrderIssues(manifestWith(["car", "car", "car"]), paths("car"));
    expect(issues.map((i) => i.code)).toEqual(["framework.area-order-duplicate", "framework.area-order-duplicate"]);
    expect(issues.every((i) => i.severity === "warning")).toBe(true);
  });
});

describe("snapshot", () => {
  const vault = (order: string) =>
    new Map<VaultPath, string>([
      [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
      [
        ".lares/manifest.yaml" as VaultPath,
        `lares: 0.4.7\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n  area_order: ${order}\n`,
      ],
      ...paths("car", "home").map((p) => [p, "# Area\n"] as [VaultPath, string]),
    ]);

  test("a valid list is kept in the manifest and raises no area-order issue", () => {
    const snapshot = buildSnapshot(vault("[home, car]"));
    expect(areaOrder(snapshot.manifest)).toEqual(["home", "car"]);
    expect(snapshot.issues.filter((i) => i.code.startsWith("framework.area-order"))).toEqual([]);
    expect(snapshot.issues.filter((i) => i.code === "framework.manifest-invalid")).toEqual([]);
  });

  test("unknown and duplicate names are warnings and the manifest stays valid", () => {
    const snapshot = buildSnapshot(vault("[home, ghost, home]"));
    expect(snapshot.manifest).not.toBeNull();
    expect(snapshot.issues.filter((i) => i.code.startsWith("framework.area-order")).map((i) => i.code)).toEqual([
      "framework.area-order-unknown",
      "framework.area-order-duplicate",
    ]);
    expect(snapshot.issues.filter((i) => i.severity === "error" && i.code.startsWith("framework.area"))).toEqual([]);
  });

  test("a value that is not a list of names breaks the manifest schema", () => {
    const snapshot = buildSnapshot(vault("car"));
    expect(snapshot.issues.some((i) => i.code === "framework.manifest-invalid")).toBe(true);
    const slash = buildSnapshot(vault('["areas/car"]'));
    expect(slash.issues.some((i) => i.code === "framework.manifest-invalid")).toBe(true);
  });
});
