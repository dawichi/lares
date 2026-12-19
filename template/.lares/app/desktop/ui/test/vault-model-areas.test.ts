import { describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath } from "@lares/core";
import { areas } from "../src/lib/vault-model.ts";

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
