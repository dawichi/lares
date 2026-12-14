import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { appLocation, installMacApp } from "../src/macos-app.ts";
import { parseArgs } from "../src/main.ts";
import { tempVault, write } from "./git-vault.ts";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});

function fixture() {
  const { dir, cleanup: remove } = tempVault({ git: false });
  cleanup.push(remove);
  const home = join(dir, "home");
  const vault = join(dir, "First vault");
  const app = join(home, "Applications", "Lares.app");
  mkdirSync(vault);
  write(vault, ".lares/app/desktop/src-tauri/icons/Lares.icns", "icon");
  write(vault, ".lares/app/cli/src/dashboard-allow.ts", 'console.log("test");');
  write(vault, "binary", "original");
  return { vault, home, app, binary: join(vault, "binary") };
}

test("app creation is opt-in and limited to the dashboard", () => {
  expect(parseArgs(["dashboard", "--build", "--install-app"], "/tmp")).toMatchObject({ build: true, installApp: true });
  expect(parseArgs(["serve", "--install-app"], "/tmp").error).toBeDefined();
});

test("a foreign launcher is preserved", async () => {
  const { home, vault, app, binary } = fixture();
  write(app, "Contents/MacOS/applet", "keep me");
  await expect(installMacApp(vault, binary, async () => 0, home)).rejects.toThrow("Refusing to overwrite");
  expect(readFileSync(join(app, "Contents/MacOS/applet"), "utf8")).toBe("keep me");
});

test.skipIf(process.platform === "win32")("a symlink cannot redirect a bundle installation", async () => {
  const { home, vault, app, binary } = fixture();
  mkdirSync(join(home, "Applications"), { recursive: true });
  symlinkSync(vault, app);
  await expect(installMacApp(vault, binary, async () => 0, home)).rejects.toThrow("Refusing to overwrite");
});

test("the dashboard is the executable, updates preserve the old copy on signing failure and protect other vaults", async () => {
  const { home, vault, app, binary } = fixture();
  const ok = async () => 0;
  expect(await installMacApp(vault, binary, ok, home)).toBe(app);
  expect(appLocation(vault, home)).toEqual({ path: app, managed: true });
  const exe = join(app, "Contents/MacOS/Lares");
  expect(readFileSync(exe, "utf8")).toBe("original");
  expect(readFileSync(join(app, "Contents/Info.plist"), "utf8")).toContain("<string>Lares.icns</string>");
  const other = join(home, "Other");
  mkdirSync(other);
  expect(appLocation(other, home).path).not.toBe(app);
  expect(appLocation(other, home).managed).toBe(false);
  write(vault, "binary", "updated");
  await expect(installMacApp(vault, binary, async (cmd) => (cmd.includes("--sign") ? 1 : 0), home)).rejects.toThrow(
    "sign",
  );
  expect(readFileSync(exe, "utf8")).toBe("original");
  await installMacApp(vault, binary, ok, home);
  expect(readFileSync(exe, "utf8")).toBe("updated");
  write(app, "personal", "extra");
  await expect(installMacApp(vault, binary, ok, home)).rejects.toThrow("Unexpected files");
  expect(readFileSync(join(app, "personal"), "utf8")).toBe("extra");
});
