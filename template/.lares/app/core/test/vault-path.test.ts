import { describe, expect, test } from "bun:test";
import fc from "fast-check";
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

  test("property: the same segments give the same path in both styles", () => {
    const segment = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
    fc.assert(
      fc.property(fc.array(segment, { minLength: 1, maxLength: 6 }), (segments) => {
        expect(toVaultPath(segments.join("/"), "posix")).toEqual(toVaultPath(segments.join("\\"), "win32"));
      }),
    );
  });

  test("property: a result never escapes or starts with a separator", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("a", ".", "/", "\\", ":", "C") }), (raw) => {
        for (const style of ["posix", "win32"] as const) {
          const result = toVaultPath(raw, style);
          if (result.ok) {
            expect(result.path.startsWith("/")).toBe(false);
            expect(result.path.split("/")).not.toContain("..");
            expect(result.path.split("/")).not.toContain("");
          }
        }
      }),
    );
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
