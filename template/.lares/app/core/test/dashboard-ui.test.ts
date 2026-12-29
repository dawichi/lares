import { describe, expect, test } from "bun:test";
import { buildSnapshot, parseDashboardConfig, parseDashboardUi, type VaultPath } from "../src/index.ts";

const MANIFEST_SCHEMA = await Bun.file(
  new URL("../../../schemas/framework/manifest.schema.json", import.meta.url),
).text();

const manifestYaml = (dashboard: string) =>
  `lares: 0.7.0\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\n${dashboard}`;

const snapshotFor = (dashboard: string) =>
  buildSnapshot(
    new Map<VaultPath, string>([
      [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
      [".lares/manifest.yaml" as VaultPath, manifestYaml(dashboard)],
    ]),
  );

describe("parseDashboardUi", () => {
  test("absent means legacy: no manifest, no section, no key", () => {
    expect(parseDashboardUi(null)).toEqual({ ok: true, ui: undefined });
    expect(parseDashboardUi({})).toEqual({ ok: true, ui: undefined });
    expect(parseDashboardUi({ dashboard: undefined })).toEqual({ ok: true, ui: undefined });
    expect(parseDashboardUi({ dashboard: null })).toEqual({ ok: true, ui: undefined });
    expect(parseDashboardUi({ dashboard: { allow: ["."], app_name: "Home" } })).toEqual({ ok: true, ui: undefined });
  });

  test("none, web and desktop are accepted", () => {
    for (const ui of ["none", "web", "desktop"] as const) {
      expect(parseDashboardUi({ dashboard: { ui } })).toEqual({ ok: true, ui });
    }
  });

  test("every explicit invalid value is rejected, null and undefined included", () => {
    for (const ui of [null, undefined, "", "None", "browser", " web", 1, true, [], ["web"], {}]) {
      const result = parseDashboardUi({ dashboard: { ui } });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain("dashboard.ui");
    }
  });

  test("a dashboard that is not a mapping is rejected", () => {
    for (const dashboard of ["web", 1, true, ["ui"]]) {
      expect(parseDashboardUi({ dashboard }).ok).toBe(false);
    }
  });

  test("ui, allow and app_name are independent", () => {
    const manifest = { dashboard: { ui: "none", allow: [".", "sources/notes"], app_name: "Home" } };
    expect(parseDashboardUi(manifest)).toEqual({ ok: true, ui: "none" });
    expect(parseDashboardConfig(manifest)).toEqual({ ok: true, allow: [".", "sources/notes"] });
    expect(parseDashboardConfig({ dashboard: { ui: "desktop" } })).toEqual({ ok: true, allow: ["."] });
    expect(parseDashboardUi({ dashboard: { allow: ["sources/notes"] } })).toEqual({ ok: true, ui: undefined });
  });
});

describe("manifest schema: dashboard.ui", () => {
  const invalid = (s: ReturnType<typeof snapshotFor>) => s.issues.some((i) => i.code === "framework.manifest-invalid");

  test("none, web, desktop and an absent key validate", () => {
    for (const ui of ["none", "web", "desktop"]) {
      const snapshot = snapshotFor(`dashboard:\n  ui: ${ui}\n  allow: ["."]\n  app_name: Home\n`);
      expect(invalid(snapshot)).toBe(false);
      expect(snapshot.manifest).not.toBeNull();
    }
    expect(invalid(snapshotFor('dashboard:\n  allow: ["."]\n'))).toBe(false);
  });

  test("an explicit invalid value fails validation, null and the empty value included", () => {
    for (const raw of ["null", "~", '""', "browser", "None", "1", "true", "[web]", "{}"]) {
      expect(invalid(snapshotFor(`dashboard:\n  ui: ${raw}\n`))).toBe(true);
    }
    expect(invalid(snapshotFor("dashboard:\n  ui:\n"))).toBe(true);
  });
});
