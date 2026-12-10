/**
 * Links in the dashboard (ADR 0020): the CSP and capabilities stay closed while notes show external links.
 * Chips use bundled icons and never load anything; the only way out is the desktop opener (https only).
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CSP } from "../template/.lares/app/cli/src/serve/server.ts";
import { REPO } from "./helpers.ts";

const desktop = join(REPO, "template/.lares/app/desktop");
const read = (path: string) => readFileSync(join(desktop, path), "utf8");

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(";").map((d) => {
      const [name = "", ...sources] = d.trim().split(/\s+/);
      return [name, sources] as const;
    }),
  );
}

for (const [mode, csp] of [
  [
    "desktop",
    (JSON.parse(read("src-tauri/tauri.conf.json")) as { app: { security: { csp: string } } }).app.security.csp,
  ],
  ["web", CSP],
] as const) {
  test(`${mode} CSP: no remote origin anywhere, so a chip can't load an icon, favicon or preview`, () => {
    const parsed = directives(csp);
    expect(parsed.get("img-src")).toEqual(["'self'", "data:"]);
    expect(parsed.get("default-src")).toEqual(["'self'"]);
    expect(parsed.get("frame-ancestors")).toEqual(["'none'"]);
    for (const [name, sources] of parsed)
      for (const source of sources)
        expect(`${name} ${source}`).not.toMatch(/https:|\*|wss?:|^[a-z-]+ http:(?!\/\/ipc\.localhost$)/);
  });
}

test("the desktop capability adds only the checked opener: no opener, shell or http plugin", () => {
  const capability = JSON.parse(read("src-tauri/capabilities/main.json")) as { permissions: string[] };
  expect(capability.permissions).toContain("allow-open-external-link");
  for (const permission of capability.permissions) expect(permission).toMatch(/^allow-[a-z-]+$/);
  const cargo = read("src-tauri/Cargo.toml");
  expect(cargo).not.toMatch(/tauri-plugin-(opener|shell|http)/);
});

test("the main window can't navigate away, and the opener checks every URL first", () => {
  const main = read("src-tauri/src/main.rs");
  expect(main).toContain(".on_navigation(is_app_url)");
  const external = read("vault-access/src/external.rs");
  expect(external).toMatch(/pub fn open_external\(url: &str\)[^{]*\{\s*check_external_url\(url\)\?;/);
  expect(external).not.toMatch(/"sh"|"cmd"|powershell|\/c start/i);
});

test("chips bundle their icons and request nothing", () => {
  for (const file of ["ui/src/components/LinkChip.tsx", "ui/src/markdown.tsx"]) {
    const source = read(file);
    expect(source).not.toMatch(/<img|<iframe|fetch\(|favicon\.ico|s2\/favicons|XMLHttpRequest|new Image/);
  }
  const chip = read("ui/src/components/LinkChip.tsx");
  expect(chip).toContain('rel="noopener noreferrer"');
  expect(chip).toContain('referrerPolicy="no-referrer"');
});
