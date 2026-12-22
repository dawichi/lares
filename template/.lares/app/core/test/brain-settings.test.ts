import { describe, expect, test } from "bun:test";
import {
  brainKey,
  formatHiddenPages,
  formatZoom,
  HIDEABLE_PAGES,
  isBrainKey,
  isBrainSetting,
  isStartRoute,
  parseBrainKey,
  parseHiddenPages,
  parseZoom,
  START_PAGES,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from "../src/brain-settings.ts";

const SCOPE = "0123456789abcdef";

describe("per-brain settings keys", () => {
  test("a key is b.<16 lowercase hex>.<hide|start|zoom>", () => {
    expect(parseBrainKey(brainKey(SCOPE, "hide"))).toEqual({ scope: SCOPE, setting: "hide" });
    expect(parseBrainKey(brainKey(SCOPE, "start"))).toEqual({ scope: SCOPE, setting: "start" });
    expect(parseBrainKey(brainKey(SCOPE, "zoom"))).toEqual({ scope: SCOPE, setting: "zoom" });
    for (const key of [
      "theme",
      "b.0123456789abcde.hide",
      "b.0123456789abcdef0.hide",
      "b.0123456789ABCDEF.hide",
      "b.0123456789abcdef.theme",
      "b.0123456789abcdef.hide.x",
      "b.0123456789abcdef.zoom.x",
      "b.0123456789abcdef.zooms",
      "b.0123456789ABCDEF.zoom",
      "zoom",
      "b./etc/passwd.hide",
    ])
      expect(parseBrainKey(key)).toBeNull();
    expect(isBrainKey("b.anything")).toBe(true);
    expect(isBrainKey("theme")).toBe(false);
  });
});

describe("hidden pages", () => {
  test("Settings is never hideable, and every other built-in page is", () => {
    expect(HIDEABLE_PAGES).toEqual([
      "daily",
      "agenda",
      "views",
      "areas",
      "budget",
      "knowledge",
      "data",
      "issues",
      "changes",
    ]);
    expect(parseHiddenPages("settings")).toBeNull();
  });

  test("none is an empty list; lists are distinct known pages", () => {
    expect(parseHiddenPages("none")).toEqual([]);
    expect(parseHiddenPages("agenda,views")).toEqual(["agenda", "views"]);
    for (const bad of ["", "agenda,", ",agenda", "agenda,agenda", "agenda, views", "Agenda", "home", "none,agenda"])
      expect(parseHiddenPages(bad)).toBeNull();
  });

  test("the stored text has one canonical order", () => {
    expect(formatHiddenPages([])).toBe("none");
    expect(formatHiddenPages(["views", "agenda", "agenda"])).toBe("agenda,views");
    expect(formatHiddenPages(["settings", "home", "data"])).toBe("data");
  });
});

describe("startup routes", () => {
  test("`groups` starts a route but is not a page the sidebar can hide", () => {
    expect(START_PAGES).toEqual([...HIDEABLE_PAGES, "groups"]);
    expect(HIDEABLE_PAGES as readonly string[]).not.toContain("groups");
  });

  test("a built-in page, then at most two lowercase segments", () => {
    for (const ok of [
      "daily",
      "agenda",
      "agenda/board",
      "areas",
      "areas/health",
      "areas/health/charts",
      "views/net-worth",
      "groups/money",
      "groups/home-2",
    ])
      expect(isStartRoute(ok)).toBe(true);
    for (const bad of [
      "",
      "settings",
      "notes/a",
      "areas/a/b/c",
      "areas//b",
      "areas/../x",
      "areas/Health",
      "/areas",
      "#/areas",
      "areas/a%2fb",
      "areas/é",
      `areas/${"a".repeat(65)}`,
      "groups/",
      "groups/Money",
      "groups/a/b/c",
      "groups/a%2fb",
      "groups/../x",
      "group/money",
      `groups/${"a".repeat(65)}`,
    ])
      expect(isStartRoute(bad)).toBe(false);
    expect(isStartRoute(`areas/${"a".repeat(64)}`)).toBe(true);
  });

  test("an entry is checked by its key's shape", () => {
    expect(isBrainSetting(brainKey(SCOPE, "hide"), "none")).toBe(true);
    expect(isBrainSetting(brainKey(SCOPE, "start"), "areas/health")).toBe(true);
    expect(isBrainSetting(brainKey(SCOPE, "start"), "none")).toBe(false);
    expect(isBrainSetting(brainKey(SCOPE, "hide"), "areas/health")).toBe(false);
    // A group's page can be the start page (v0.5.1), but `groups` is no sidebar page: it can never be hidden.
    expect(isBrainSetting(brainKey(SCOPE, "start"), "groups/money")).toBe(true);
    expect(isBrainSetting(brainKey(SCOPE, "hide"), "groups")).toBe(false);
    expect(isBrainSetting(brainKey(SCOPE, "hide"), "agenda,groups")).toBe(false);
    expect(parseHiddenPages("groups")).toBeNull();
    expect(isBrainSetting(brainKey(SCOPE, "hide"), ["none"])).toBe(false);
    expect(isBrainSetting("theme", "dark")).toBe(false);
  });
});

describe("desktop zoom", () => {
  test("the range is 50 to 200 percent in steps of 10, and 100 is the default", () => {
    expect([ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, ZOOM_DEFAULT]).toEqual([50, 200, 10, 100]);
    expect((ZOOM_DEFAULT - ZOOM_MIN) % ZOOM_STEP).toBe(0);
  });

  test("every step of the range is a zoom, written as plain decimal text", () => {
    for (let percent = ZOOM_MIN; percent <= ZOOM_MAX; percent += ZOOM_STEP) {
      expect(parseZoom(String(percent))).toBe(percent);
      expect(isBrainSetting(brainKey(SCOPE, "zoom"), String(percent))).toBe(true);
    }
  });

  test("anything else is refused", () => {
    for (const bad of [
      "",
      "0",
      "40",
      "49",
      "51",
      "125",
      "210",
      "1000",
      "050",
      "+90",
      "-90",
      " 90",
      "90 ",
      "9e1",
      "1.5",
      "100%",
      "९०",
      "large",
    ]) {
      expect(parseZoom(bad)).toBeNull();
      expect(isBrainSetting(brainKey(SCOPE, "zoom"), bad)).toBe(false);
    }
    expect(isBrainSetting(brainKey(SCOPE, "zoom"), 120)).toBe(false);
    expect(isBrainSetting(brainKey(SCOPE, "zoom"), ["120"])).toBe(false);
    expect(isBrainSetting("zoom", "120")).toBe(false);
  });

  test("a zoom is not a hide list or a start route, and the other settings are not zooms", () => {
    expect(isBrainSetting(brainKey(SCOPE, "hide"), "100")).toBe(false);
    expect(isBrainSetting(brainKey(SCOPE, "start"), "100")).toBe(false);
    expect(isBrainSetting(brainKey(SCOPE, "zoom"), "agenda")).toBe(false);
  });

  test("the default is never stored", () => {
    expect(formatZoom(100)).toBeNull();
    expect(formatZoom(130)).toBe("130");
    expect(formatZoom(50)).toBe("50");
  });
});
