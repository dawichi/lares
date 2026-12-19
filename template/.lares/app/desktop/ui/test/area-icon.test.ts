import { describe, expect, test } from "bun:test";
import { AREA_ICONS, AREA_TONES, areaIconName, areaTone } from "../src/lib/area-icon.ts";

describe("area icon and tone", () => {
  test("the icon set is exactly the approved list, without duplicates", () => {
    expect(AREA_ICONS).toHaveLength(45);
    expect(new Set(AREA_ICONS).size).toBe(AREA_ICONS.length);
    expect(AREA_ICONS).toContain("piggy-bank");
    expect(AREA_ICONS).toContain("gamepad-2");
    expect(AREA_ICONS).toContain("building-2");
  });

  test("the tones map to the six chart palette tokens", () => {
    expect(AREA_TONES).toEqual({
      blue: "chart-1",
      amber: "chart-2",
      green: "chart-3",
      rose: "chart-4",
      violet: "chart-5",
      teal: "chart-6",
    });
  });

  test("known names pass, anything else is ignored", () => {
    expect(areaIconName("wallet")).toBe("wallet");
    expect(areaIconName("Wallet")).toBeUndefined();
    expect(areaIconName("rocket")).toBeUndefined();
    expect(areaIconName("")).toBeUndefined();
    expect(areaIconName(3)).toBeUndefined();
    expect(areaIconName(undefined)).toBeUndefined();
    expect(areaTone("teal")).toBe("teal");
    expect(areaTone("red")).toBeUndefined();
    expect(areaTone("toString")).toBeUndefined();
    expect(areaTone(null)).toBeUndefined();
  });
});
