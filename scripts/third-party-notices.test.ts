import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Third-party code adapted into Lares' own files keeps its notice (Apache-2.0 section 4). Every adapted file is
 * listed here and in template/.lares/app/THIRD-PARTY-NOTICES.md; the license text it points to must be present
 * and unchanged. Part of the LARES-080 license check.
 */
const APP = fileURLToPath(new URL("../template/.lares/app/", import.meta.url));
const read = (path: string) => readFileSync(APP + path, "utf8");

/** SHA-256 of the Apache-2.0 text as shipped in the SES 2.3.0 package (LICENSE). */
const APACHE_SHA256 = "597e83726ebc5d154b9c2e4259a35fefa9c054304829b8b5d32190b79d8f27a1";

const ADAPTED = [
  {
    file: "desktop/ui/public/harden.js",
    license: "licenses/Apache-2.0.txt",
    sha256: APACHE_SHA256,
    notices: [
      "Copyright 2018 Endo Contributors",
      "Copyright (C) 2011 Google Inc.",
      'Licensed under the Apache License, Version 2.0 (the "License")',
      "Changed by The Lares Authors",
    ],
  },
];

test.each(ADAPTED)("$file keeps its third-party notice", ({ file, license, sha256, notices }) => {
  const header = read(file).split("*/")[0] ?? "";
  for (const notice of notices) expect(header).toContain(notice);
  expect(header).toContain(license);
  const text = readFileSync(APP + license);
  expect(createHash("sha256").update(text).digest("hex")).toBe(sha256);
  const index = read("THIRD-PARTY-NOTICES.md");
  expect(index).toContain(`\`${file}\``);
  expect(index).toContain(`(${license})`);
});

/** shadcn/ui components copied into the UI (MIT): each says so, and the notice and license text are present. */
test("every shadcn/ui component file keeps its notice", () => {
  const dir = "desktop/ui/src/components/ui/";
  const files = [...new Bun.Glob("*.tsx").scanSync(APP + dir)];
  expect(files.length).toBeGreaterThan(5);
  for (const file of files) expect(read(dir + file).split("*/")[0], file).toContain("shadcn/ui");
  const license = read("licenses/MIT-shadcn-ui.txt");
  expect(license).toContain("Copyright (c) 2023 shadcn");
  expect(license).toContain("The above copyright notice and this permission notice shall be included");
  const index = read("THIRD-PARTY-NOTICES.md");
  expect(index).toContain(`\`${dir}\``);
  expect(index).toContain("(licenses/MIT-shadcn-ui.txt)");
});

/** IBM Plex fonts bundled into the UI (SIL OFL 1.1): the notice, the full license text and the font list. */
test("the bundled IBM Plex fonts keep their OFL notice", () => {
  const license = read("licenses/OFL-1.1-IBM-Plex.txt");
  expect(license).toContain("Copyright 2017, 2019 IBM Corp.");
  expect(license).toContain("SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007");
  expect(license).toContain("Permission is hereby granted, free of charge, to any person obtaining");
  expect(license).toContain("5) The Font Software, modified or unmodified, in part or in whole,");
  const css = read("desktop/ui/src/fonts.css");
  expect(css.split("*/")[0]).toContain("licenses/OFL-1.1-IBM-Plex.txt");
  for (const family of ["IBM Plex Sans", "IBM Plex Mono"]) expect(css).toContain(`font-family: "${family}"`);
  const index = read("THIRD-PARTY-NOTICES.md");
  expect(index).toContain("`desktop/ui/src/fonts.css`");
  expect(index).toContain("(licenses/OFL-1.1-IBM-Plex.txt)");
  // Only woff2 files from the installed packages: nothing fetched from a CDN.
  const sources = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1] ?? "");
  expect(sources.length).toBe(12);
  for (const src of sources)
    expect(src).toMatch(/^\.\.\/node_modules\/@fontsource\/ibm-plex-(sans|mono)\/files\/[^/]+\.woff2$/);
});
