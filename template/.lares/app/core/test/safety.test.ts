import { describe, expect, test } from "bun:test";
import {
  ancestors,
  classifyFde,
  fdeFinding,
  isWithin,
  parseFindmnt,
  SAFETY_CODES,
  safetyFinding,
} from "../src/index.ts";

describe("paths", () => {
  test("isWithin respects segment boundaries and Windows case", () => {
    expect(isWithin("/home/a/vault", "/home/a", "linux")).toBe(true);
    expect(isWithin("/home/ab/vault", "/home/a", "linux")).toBe(false);
    expect(isWithin("/home/a", "/home/a/", "linux")).toBe(true);
    expect(isWithin("C:\\Users\\A\\OneDrive\\x", "c:/users/a/onedrive", "win32")).toBe(true);
    expect(isWithin("/Home/A/x", "/home/a", "linux")).toBe(false);
  });

  test("ancestors lists the path up to the root", () => {
    expect(ancestors("/home/a/vault", "linux")).toEqual(["/home/a/vault", "/home/a", "/home", "/"]);
    expect(ancestors("C:\\Users\\a", "win32")).toEqual(["c:/users/a", "c:/users", "c:/"]);
    expect(ancestors("/", "linux")).toEqual(["/"]);
  });
});

describe("FDE", () => {
  test("findmnt raw output is unescaped", () => {
    expect(parseFindmnt("/dev/sda1 ext4 /media/My\\x20Disk\n")).toEqual({
      source: "/dev/sda1",
      fstype: "ext4",
      target: "/media/My Disk",
    });
    expect(parseFindmnt("")).toBeNull();
  });

  test("only off and unknown produce warnings", () => {
    expect(fdeFinding("on")).toBeNull();
    expect(fdeFinding("off")?.code).toBe("safety.fde-off");
    expect(fdeFinding("unknown")?.severity).toBe("warning");
    expect(classifyFde({ platform: "linux", findmnt: "/dev/sda2 ext4 /", lsblk: "sda2 part\nweird thing\n" })).toBe(
      "unknown",
    );
  });
});

test("severity follows the catalog: only the uncertain or advisory codes are warnings", () => {
  const warnings = Object.keys(SAFETY_CODES).filter((code) => safetyFinding(code as never, "").severity === "warning");
  expect(warnings).toEqual([
    "safety.source-restored",
    "safety.nested-repository",
    "safety.session-pending",
    "safety.sync-unknown",
    "safety.fde-off",
    "safety.fde-unknown",
    "safety.framework-customized",
    "safety.os-unsupported",
  ]);
});
