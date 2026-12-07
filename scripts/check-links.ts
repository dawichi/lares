/**
 * Fails when a relative Markdown link in a tracked document points to a missing file (DOC-004).
 * Usage: bun scripts/check-links.ts
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { $ } from "bun";

const LINK = /\]\(([^)\s#]+)(?:#[^)]*)?\)/g;

const files = (await $`git ls-files -co --exclude-standard -- '*.md'`.text()).split("\n").filter(Boolean);

const broken: string[] = [];
for (const file of files) {
  const text = await Bun.file(file).text();
  for (const match of text.matchAll(LINK)) {
    const target = match[1];
    if (target === undefined || /^[a-z]+:/i.test(target)) continue;
    if (!existsSync(resolve(dirname(file), target))) broken.push(`${file} -> ${target}`);
  }
}

if (broken.length > 0) {
  console.error(`Broken links (${broken.length}):\n${broken.join("\n")}`);
  process.exit(1);
}
console.log(`Links OK (${files.length} Markdown files).`);
