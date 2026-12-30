import { describe, expect, test } from "bun:test";
import { relativeToVault, toVaultPath } from "../src/vault-path.ts";

describe("toVaultPath", () => {
  test("normalizes separators and dot segments", () => {
    expect(toVaultPath("areas/./home//status.md")).toEqual({ ok: true, path: "areas/home/status.md" as never });
    expect(toVaultPath("areas\\home\\status.md", "win32")).toEqual({ ok: true, path: "areas/home/status.md" as never });
    expect(toVaultPath("areas/x/../home/status.md")).toEqual({ ok: true, path: "areas/home/status.md" as never });
  });

  test("on posix, a backslash is part of the name, not a separator", () => {
    expect(toVaultPath("a\\b")).toEqual({ ok: true, path: "a\\b" as never });
  });

  test.each([
    ["/etc/passwd", "posix"],
    ["../outside", "posix"],
    ["a/../../outside", "posix"],
    ["C:\\Users\\x", "win32"],
    ["c:relative", "win32"],
    ["\\\\server\\share\\x", "win32"],
    ["\\rooted", "win32"],
    ["", "posix"],
    ["a\0b", "posix"],
  ] as const)("rejects %p (%s)", (raw, style) => {
    expect(toVaultPath(raw, style).ok).toBe(false);
  });
});

describe("relativeToVault", () => {
  test("posix", () => {
    expect(relativeToVault("/home/r/brain/loops.md", "/home/r/brain", "posix")).toEqual({
      ok: true,
      path: "loops.md" as never,
    });
    expect(relativeToVault("/home/r/brainy/loops.md", "/home/r/brain", "posix").ok).toBe(false);
    expect(relativeToVault("/home/r/brain", "/home/r/brain", "posix").ok).toBe(false);
  });

  test("win32 is case-insensitive and accepts either separator", () => {
    expect(relativeToVault("C:\\Users\\R\\Brain\\areas\\home\\status.md", "c:/users/r/brain", "win32")).toEqual({
      ok: true,
      path: "areas/home/status.md" as never,
    });
    expect(relativeToVault("D:\\other\\x.md", "C:\\Users\\R\\Brain", "win32").ok).toBe(false);
  });
});
