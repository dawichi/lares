import { describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath } from "@lares/core";
import { destination, identity } from "../src/lib/identity.ts";
import { href, parseRoute } from "../src/router.ts";

const MANIFEST_SCHEMA = await Bun.file(
  new URL("../../../../schemas/framework/manifest.schema.json", import.meta.url),
).text();

/** Whether the manifest schema rejects this `dashboard` section. */
function rejected(dashboard: string): boolean {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
    [
      ".lares/manifest.yaml" as VaultPath,
      `lares: 0.5.1\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n${dashboard}`,
    ],
  ]);
  return buildSnapshot(files).issues.some((i) => i.code === "framework.manifest-invalid");
}

describe("the group page route (v0.5.1)", () => {
  test("`#/groups/<slug>` parses and writes back to the same address", () => {
    for (const slug of ["money", "home-garden", "a_b-2"]) {
      const route = parseRoute(`#/groups/${slug}`);
      expect(route).toEqual({ view: "groups", slug });
      expect(href(route)).toBe(`#/groups/${slug}`);
    }
  });

  test("an address with no group, an uppercase or encoded slug, or extra segments is not a group page", () => {
    for (const bad of [
      "#/groups",
      "#/groups/",
      "#/groups/Money",
      "#/groups/a%20b",
      "#/groups/a/b",
      `#/groups/${"a".repeat(65)}`,
    ])
      expect(parseRoute(bad).view, bad).toBe("areas");
  });

  test("a group as dashboard.home is accepted, and only there", () => {
    expect(destination("groups/money", false, { groups: true })).toEqual({ view: "groups", slug: "money" });
    // Pins and navigation links never use it: a group cannot hold a group or itself.
    expect(destination("groups/money", false)).toBeNull();
    expect(identity({ dashboard: { home: "groups/money" } }, false).home).toEqual({ view: "groups", slug: "money" });
    expect(identity({ dashboard: { navigation: [{ route: "groups/money", label: "Money" }] } }, false).links).toEqual(
      [],
    );
  });

  test("an unusable home keeps Daily", () => {
    for (const home of ["groups", "groups/Money", "groups/a/b", "group/money"])
      expect(identity({ dashboard: { home } }, false).home).toEqual({ view: "daily" });
  });

  test("the manifest schema accepts a group page as home and nowhere else", () => {
    expect(rejected("  home: groups/money\n")).toBe(false);
    expect(rejected("  home: groups/home-garden_2\n")).toBe(false);
    expect(rejected("  home: groups/Money\n")).toBe(true);
    expect(rejected("  home: groups\n")).toBe(true);
    expect(rejected("  home: groups/a/b\n")).toBe(true);
    expect(rejected("  navigation:\n    - { route: groups/money, label: Money }\n")).toBe(true);
    expect(rejected("  sidebar:\n    workspace:\n      - { route: groups/money }\n")).toBe(true);
  });
});
