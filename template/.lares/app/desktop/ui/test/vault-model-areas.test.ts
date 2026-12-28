import { describe, expect, test } from "bun:test";
import { buildSnapshot, VaultFiles, type VaultPath } from "@lares/core";
import { areas, noteBody } from "../src/lib/vault-model.ts";

const schema = (name: string) => Bun.file(new URL(`../../../../schemas/${name}`, import.meta.url)).text();
const STATUS_SCHEMA = await schema("types/status.schema.json");
const MANIFEST_SCHEMA = await schema("framework/manifest.schema.json");

const AREAS: Record<string, string> = {
  car: "The car",
  fun: "Fun",
  home: "Home",
  work: "Work",
};

function load(order?: string) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
  ]);
  for (const [name, title] of Object.entries(AREAS)) {
    files.set(
      `areas/${name}/status.md` as VaultPath,
      `---\ntype: status\narea: ${name}\nupdated: 2026-01-01\nsummary: ${title} summary\n---\n# ${title}\n`,
    );
  }
  if (order !== undefined) {
    files.set(
      ".lares/manifest.yaml" as VaultPath,
      `lares: 0.4.7\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n  area_order: ${order}\n`,
    );
  }
  return { snapshot: buildSnapshot(files), files };
}

const order = (source: string | undefined) => {
  const { snapshot, files } = load(source);
  return areas(snapshot, files).map((a) => a.name);
};

describe("areas() order", () => {
  test("default: alphabetical by visible title", () => {
    expect(order(undefined)).toEqual(["fun", "home", "car", "work"]);
    expect(order("[]")).toEqual(["fun", "home", "car", "work"]);
  });

  test("listed areas first, the rest by title", () => {
    expect(order("[work, car]")).toEqual(["work", "car", "fun", "home"]);
  });

  test("unknown names are skipped", () => {
    expect(order("[ghost, home]")).toEqual(["home", "fun", "car", "work"]);
  });

  test("an area missing from the list, such as a new one, still shows", () => {
    expect(order("[work, fun, home]")).toEqual(["work", "fun", "home", "car"]);
  });

  test("duplicates lose nothing", () => {
    expect(order("[car, car, work, car]")).toEqual(["car", "work", "fun", "home"]);
  });

  test("an invalid manifest falls back to the default order", () => {
    expect(order("car")).toEqual(["fun", "home", "car", "work"]);
  });
});

describe("an area whose status.md can't be read stays listed (#14)", () => {
  const DAMAGED: Record<string, string> = {
    // Invalid YAML: an unquoted colon inside the value.
    boat: "---\ntype: status\nsummary: Service: due in May\n---\n# Boat secrets\n",
    // A type no schema defines.
    bike: "---\ntype: mystery\n---\n# Bike\n",
    // No type line.
    camp: "---\nsummary: Tent\n---\n# Camp\n",
    // No frontmatter at all.
    dog: "# Dog\nWalks.\n",
    // A malformed frontmatter edge.
    gym: "--- \nprivate: true\n---\n# Gym\n",
  };

  function damaged() {
    const { files } = load();
    for (const [name, text] of Object.entries(DAMAGED)) files.set(`areas/${name}/status.md` as VaultPath, text);
    const all = new VaultFiles(files, [{ path: "areas/pool/status.md" as VaultPath, reason: "not UTF-8 text" }]);
    return { snapshot: buildSnapshot(all), files: all };
  }

  test("every area folder with a status.md is an area, the damaged ones by folder name only", () => {
    const { snapshot, files } = damaged();
    const list = areas(snapshot, files);
    expect(list.map((a) => a.name).sort()).toEqual(
      ["bike", "boat", "camp", "car", "dog", "fun", "gym", "home", "pool", "work"].sort(),
    );
    for (const name of [...Object.keys(DAMAGED), "pool"]) {
      const area = list.find((a) => a.name === name);
      expect(area).toMatchObject({ unreadable: true, title: name.charAt(0).toUpperCase() + name.slice(1) });
      expect(area?.summary).toBeUndefined();
      expect(noteBody(area?.note as never, files)).toBe("");
    }
    expect(list.find((a) => a.name === "home")?.unreadable).toBeUndefined();
  });

  test("doctor explains each one: invalid YAML, unknown type, no type, unreadable", () => {
    const { snapshot } = damaged();
    const codes = (name: string) =>
      snapshot.issues.filter((i) => i.path === `areas/${name}/status.md`).map((i) => [i.code, i.severity]);
    expect(codes("boat")).toEqual([["frontmatter.invalid-yaml", "error"]]);
    expect(codes("bike")).toEqual([["note.unknown-type", "error"]]);
    expect(codes("camp")).toEqual([["status.untyped", "warning"]]);
    expect(codes("dog")).toEqual([["status.untyped", "warning"]]);
    expect(codes("gym")).toEqual([["frontmatter.invalid-yaml", "error"]]);
    expect(codes("pool")).toEqual([["file.unreadable", "error"]]);
  });
});
