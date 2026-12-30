import { describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath } from "@lares/core";
import { todayFor } from "../src/vault.tsx";

const SCHEMA = await Bun.file(new URL("../../../../schemas/framework/manifest.schema.json", import.meta.url)).text();
const NOW = new Date("2026-12-31T23:30:00Z");

function day(manifest: string | undefined, systemZone: string): string {
  const files = new Map<VaultPath, string>([[".lares/schemas/framework/manifest.schema.json" as VaultPath, SCHEMA]]);
  if (manifest !== undefined) files.set(".lares/manifest.yaml" as VaultPath, manifest);
  return todayFor(buildSnapshot(files), NOW, systemZone);
}

const manifest = (timezone: string, extra = "") =>
  `lares: 0.7.0\nbun: 1.3.0\nvault:\n  name: Test\n${timezone}modules: []\n${extra}`;

describe("the dashboard's today", () => {
  test("the vault timezone wins over the system's, also when another manifest key is invalid", () => {
    for (const extra of ["", "unknown_key: true\n"]) {
      expect(day(manifest("  timezone: Europe/Madrid\n", extra), "UTC")).toBe("2027-01-01");
      expect(day(manifest("  timezone: America/New_York\n", extra), "Europe/Madrid")).toBe("2026-12-31");
    }
  });

  test("without a usable vault timezone it follows the system zone, and UTC only last", () => {
    for (const text of [undefined, manifest(""), manifest("  timezone: Not/AZone\n"), "vault: [\n"]) {
      expect(day(text, "Europe/Madrid")).toBe("2027-01-01");
    }
    expect(day(undefined, "Not/AZone")).toBe("2026-12-31");
  });
});
