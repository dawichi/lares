import { expect, test } from "bun:test";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { uiCommand } from "../src/ui.ts";
import { tempVault, write } from "./git-vault.ts";

const base = ".lares/app/desktop/ui/src/personal/";
const theme = "custom/ui/surface.css";
test("owner draft needs approval for the exact source and current destination; leaves core alone", () => {
  const { dir, cleanup } = tempVault({ git: false });
  try {
    const dest = `${base}surface.css`;
    const read = (file: string) => readFileSync(join(dir, file), "utf8");
    write(dir, dest, "stock");
    write(dir, theme, "main { color: red }");
    write(dir, "custom/ui/index.ts", "ignored");
    write(dir, ".lares/app/core/src/index.ts", "original");
    write(dir, ".lares/app/CUSTOM.md", "# Other\n");
    const apply = () => [
      "apply",
      "--approve",
      `ordinary:${/Plan digest: (\w+)/.exec(uiCommand(["plan"], dir).out)?.[1]}`,
    ];
    const first = apply();
    expect(read(dest)).toBe("stock");
    write(dir, theme, "body {}");
    expect(uiCommand(first, dir).code).toBe(2);
    const second = apply();
    write(dir, dest, "new base");
    expect(uiCommand(second, dir).code).toBe(2);
    expect(uiCommand(apply(), dir).code).toBe(0);
    expect(read(dest)).toBe("body {}");
    expect(read(".lares/app/core/src/index.ts")).toBe("original");
    expect(read(".lares/app/CUSTOM.md")).toContain("# Other");
    expect(read(".lares/app/CUSTOM.md")).toContain(dest);
    expect(uiCommand(["plan"], dir).out).toContain("No file changes");
  } finally {
    cleanup();
  }
});
test("refuse binary, oversized, secret-bearing or linked drafts", () => {
  const { dir, cleanup } = tempVault({ git: false });
  try {
    write(dir, `${base}surface.css`, "stock");
    for (const data of ["\0", "a".repeat(524289), `ghp_${"x".repeat(38)}`]) {
      write(dir, theme, data);
      expect(uiCommand(["plan"], dir).code).toBe(2);
    }
    if (process.platform !== "win32") {
      symlinkSync(join(dir, theme), join(dir, "custom/ui/Surface.tsx"));
      expect(uiCommand(["plan"], dir).out).toContain("regular file");
    }
  } finally {
    cleanup();
  }
});
