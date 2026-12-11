import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lockedVersion, problems } from "../scripts/audit-ignores.ts";
import { checkAges, compatibilityKey, lockedCrates, sameInstant } from "../scripts/check-crate-age.ts";

const LOCK = `version = 4

[[package]]
name = "lares-dashboard"
version = "0.0.0"

[[package]]
name = "serde"
version = "1.0.229"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "tauri"
version = "2.12.7"
source = "registry+https://github.com/rust-lang/crates.io-index"
`;

test("lockedCrates reads crates.io packages only (path crates are skipped)", () => {
  expect(lockedCrates(LOCK)).toEqual([
    { name: "serde", version: "1.0.229" },
    { name: "tauri", version: "2.12.7" },
  ]);
  expect(lockedVersion(LOCK, "tauri")).toBe("2.12.7");
  expect(lockedVersion(LOCK, "wry")).toBeNull();
});

test("the 14-day rule is measured from the date the lock changed; exceptions are honored", () => {
  const record = { "serde@1.0.229": "2026-07-18T00:00:00Z", "tauri@2.12.7": "2026-11-18T00:00:00Z" };
  const crates = lockedCrates(LOCK);
  expect(checkAges(crates, record, new Date("2026-12-07T00:00:00Z"))).toEqual({ missing: [], tooNew: [] });
  expect(checkAges(crates, record, new Date("2026-11-25T00:00:00Z")).tooNew).toEqual([
    "tauri@2.12.7 (published 2026-11-18)",
  ]);
  expect(
    checkAges(crates, record, new Date("2026-11-25T00:00:00Z"), { "tauri@2.12.7": "security fix" }).tooNew,
  ).toEqual([]);
  expect(checkAges(crates, {}, new Date("2026-12-07T00:00:00Z")).missing).toEqual(["serde@1.0.229", "tauri@2.12.7"]);
});

test("Cargo's compatibility classes", () => {
  expect(compatibilityKey("1.5.1")).toBe("1");
  expect(compatibilityKey("0.2.19")).toBe("0.2");
  expect(compatibilityKey("0.0.7")).toBe("0.0.7");
  expect(compatibilityKey("1.2.3+spec-1.1.0")).toBe("1");
});

test("audit ignores fail after their review date or when tauri changes", () => {
  const file = {
    tauri: "2.12.7",
    ignores: [
      {
        id: "RUSTSEC-2026-0649",
        crate: "serde_json",
        reason: "too new",
        review: "2026-12-21",
        approved: "maintainer 2026-12-07",
      },
    ],
  };
  expect(problems(file, "2.12.7", "2026-12-21")).toEqual([]);
  expect(problems(file, "2.12.7", "2026-12-22")).toEqual([
    "RUSTSEC-2026-0649 (serde_json): review date 2026-12-21 has passed",
  ]);
  expect(problems(file, "2.13.0", "2026-12-07")[0]).toContain("review every ignore");
  const unapproved = { ...file, ignores: [{ ...file.ignores[0], approved: "" }] } as typeof file;
  expect(problems(unapproved, "2.12.7", "2026-12-07")).toEqual([
    "RUSTSEC-2026-0649: `approved` must say who decided (maintainer or agent, with the date)",
  ]);
});

test("the committed record and ignore list are in force", () => {
  const record = JSON.parse(readFileSync(join(import.meta.dir, "../scripts/data/crate-dates.json"), "utf8"));
  const lock = readFileSync(join(import.meta.dir, "../template/.lares/app/desktop/Cargo.lock"), "utf8");
  // Only `missing` is checked here (date-independent); the age rule itself runs in `bun run check`.
  expect(checkAges(lockedCrates(lock), record, new Date("2026-12-07T00:00:00Z"), {}).missing).toEqual([]);
  const ignores = JSON.parse(readFileSync(join(import.meta.dir, "../scripts/data/audit-ignores.json"), "utf8"));
  expect(ignores.tauri).toBe(lockedVersion(lock, "tauri"));
});

test("the tamper sample compares publish times as instants, not strings", () => {
  expect(sameInstant("2026-10-16T22:56:46.041660Z", "2026-10-16T22:56:46.04166Z")).toBe(true);
  expect(sameInstant("2026-10-16T22:56:46Z", "2026-10-16T22:56:46.000Z")).toBe(true);
  expect(sameInstant("2026-10-16T22:56:46.041660Z", "2026-10-16T22:56:47.04166Z")).toBe(false);
  expect(sameInstant("2026-10-16T22:56:46Z", "2026-10-17T22:56:46Z")).toBe(false);
  expect(sameInstant("2026-10-16T22:56:46Z", undefined)).toBe(false);
  expect(sameInstant("not a date", "not a date")).toBe(false);
});
