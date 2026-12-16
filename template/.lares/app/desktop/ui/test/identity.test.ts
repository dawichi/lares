import { expect, test } from "bun:test";
import { identity } from "../src/lib/identity.ts";

test("local names, home and navigation preserve order and area tabs", () => {
  const profile = identity(
    {
      dashboard: {
        app_name: "Mi Estudio",
        home: "areas/studio/jobs",
        navigation: [
          { label: "Trabajo", route: "areas/studio/jobs" },
          { label: "Agenda", route: "agenda/calendar" },
          { label: "Dup", route: "agenda/calendar" },
        ],
      },
    },
    false,
  );
  expect(profile).toEqual({
    name: "Mi Estudio",
    home: { view: "areas", area: "studio", tab: "jobs" },
    links: [
      { label: "Trabajo", to: { view: "areas", area: "studio", tab: "jobs" } },
      { label: "Agenda", to: { view: "agenda", mode: "calendar" } },
    ],
  });
});
test("no external destinations, malformed names, unknown routes or absent modules", () => {
  for (const route of [
    "https://example.invalid",
    "javascript:x",
    "../foo",
    "budget",
    "views/a/extra",
    "data/dataset/secret",
    "notes/private.md",
    "x",
    "__proto__",
  ]) {
    expect(
      identity({ dashboard: { app_name: "../x", home: route, navigation: [null, { label: "Bad", route }] } }, false),
    ).toEqual(identity(null, false));
  }
  expect(identity({ dashboard: { home: "budget" } }, true).home.view).toBe("budget");
});
