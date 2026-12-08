import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scanText } from "@lares/core";
import { safeLocation } from "./evolution-files.ts";

const MAX_PROFILE_FILE = 256 * 1024;

function fold(value: string): string {
  return value
    .replace(/\\u([a-f0-9]{4})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function collectNames(text: string, names: Set<string>) {
  for (const match of text.matchAll(
    /^(?:# |\|\s*|(?:full[ -]?)?name:\s*)([\p{L}\p{M}'’.-]+(?:[ \t]+[\p{L}\p{M}'’.-]+){1,5})(?=\s*(?:\||$))/gimu,
  )) {
    const value = fold(match[1] as string);
    if (value) names.add(value);
  }
  for (const match of text.matchAll(/^# ([\p{L}\p{M}'’.-]{3,})\s*$/gmu)) {
    const value = fold(match[1] as string);
    if (value !== "people" && value !== "profile") names.add(value);
  }
}

export function personalTerms(vault: string): string[] {
  const names = new Set<string>();
  const collect = (local: string) => {
    let entries: string[];
    try {
      if (!lstatSync(local).isDirectory()) throw new Error("Cannot safely scan the profile directory.");
      entries = readdirSync(local, { encoding: "utf8" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new Error("Cannot safely scan the profile directory.");
    }
    for (const name of entries) {
      const path = join(local, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error("Cannot scan a symlink under about/.");
      if (stat.isDirectory()) collect(path);
      else if (stat.isFile() && /\.(?:md|ya?ml|txt)$/i.test(name)) {
        if (stat.size > MAX_PROFILE_FILE) throw new Error("A profile file exceeds the scan size limit.");
        collectNames(readFileSync(path, "utf8"), names);
      }
    }
  };
  collect(safeLocation(vault, "about"));
  return [...names];
}

const HEURISTICS: readonly [string, RegExp][] = [
  ["email address", /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i],
  ["telephone number", /(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\b\d{2,4})[ .-]\d{3,4}[ .-]\d{3,4}\b/],
  [
    "street address",
    /\b(?:\d{1,6}\s+(?:[\p{L}.-]+\s+){1,6}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd)|(?:calle|avenida|rue)\s+(?:[\p{L}.-]+\s+){1,6}\d{1,6})\b/iu,
  ],
  [
    "account or identity number",
    /\b(?:account[ _-]?(?:no\.?|number)|routing[ _-]?(?:no\.?|number)|passport|national[ _-]?id|ssn)\b["']?\s*[:=]\s*["']?[a-z]{0,3}(?:[ -]?\d){5,}/i,
  ],
];

export function proposalFindings(text: string, names: readonly string[], label: string): string[] {
  // A synthetic scan path gives proposal app code the same scan rules as prose.
  const secrets = scanText("proposal.txt", text).map((finding) => `${label}, line ${finding.line}: ${finding.rule}`);
  const personal = text.split("\n").flatMap((line, index) => {
    const normalized = ` ${fold(line)} `;
    const reports = HEURISTICS.filter(([, pattern]) => pattern.test(line)).map(([rule]) => rule);
    if (names.some((name) => normalized.includes(` ${name} `))) reports.push("a name from about/");
    return reports.map((rule) => `${label}, line ${index + 1}: ${rule}`);
  });
  return [...secrets, ...personal];
}
