import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PREFERENCES,
  effectivePreferences,
  PREFERENCE_KEYS,
  PREFERENCES,
  parsePreferences,
  vaultPreferences,
} from "../src/preferences.ts";

describe("dashboard preferences", () => {
  test("every default is one of its values", () => {
    for (const key of PREFERENCE_KEYS) {
      expect(PREFERENCES[key].values as readonly string[]).toContain(DEFAULT_PREFERENCES[key]);
    }
  });

  test("parsing keeps known keys with valid values and lists the rest", () => {
    expect(parsePreferences({ theme: "dark", agenda_range: 90, density: "huge", colour: "red" })).toEqual({
      preferences: { theme: "dark", agenda_range: "90" },
      ignored: ["density", "colour"],
    });
    expect(parsePreferences(null)).toEqual({ preferences: {}, ignored: [] });
    expect(parsePreferences(["theme"]).ignored).toEqual(["(not a mapping)"]);
    expect(parsePreferences({ __proto__: "x" }).preferences).toEqual({});
  });

  test("the vault's preferences come from manifest dashboard.preferences", () => {
    expect(vaultPreferences({ dashboard: { allow: ["."], preferences: { date_format: "day-month" } } })).toEqual({
      preferences: { date_format: "day-month" },
      ignored: [],
    });
    expect(vaultPreferences(null).preferences).toEqual({});
    expect(vaultPreferences({ dashboard: "x" }).preferences).toEqual({});
  });

  test("local wins over vault, which wins over the default", () => {
    const result = effectivePreferences({ theme: "light" }, { theme: "dark", agenda_view: "board" });
    expect(result.theme).toBe("light");
    expect(result.agenda_view).toBe("board");
    expect(result.density).toBe(DEFAULT_PREFERENCES.density);
  });
});
