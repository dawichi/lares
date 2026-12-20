import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { appLocation, bundleName, installMacApp, manifestAppName } from "../src/macos-app.ts";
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
  expect(appLocation(vault, home)).toEqual({ path: app, managed: true, installed: app });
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

const plistOf = (app: string) => readFileSync(join(app, "Contents/Info.plist"), "utf8");
const idOf = (app: string) => /dev\.lares\.dashboard\.v[0-9a-f]{16}/.exec(plistOf(app))?.[0];
const apps = (home: string) =>
  readdirSync(join(home, "Applications"))
    .filter((name) => !name.startsWith("."))
    .sort();

test("a custom name changes the bundle name only; executable, icon, identifier and binding stay fixed", async () => {
  const { home, vault, binary } = fixture();
  const ok = async () => 0;
  const first = await installMacApp(vault, binary, ok, home);
  const defaultId = idOf(first);
  expect(defaultId).toMatch(/^dev\.lares\.dashboard\.v/);

  const path = await installMacApp(vault, binary, ok, home, "Home Base");
  expect(path).toBe(join(home, "Applications", "Home Base.app"));
  const info = plistOf(path);
  expect(info).toContain("<key>CFBundleName</key><string>Home Base</string>");
  expect(info).toContain("<key>CFBundleDisplayName</key><string>Home Base</string>");
  expect(info).toContain("<key>CFBundleExecutable</key><string>Lares</string>");
  expect(info).toContain("<key>CFBundleIconFile</key><string>Lares.icns</string>");
  expect(idOf(path)).toBe(defaultId);
  expect(readFileSync(join(path, "Contents/MacOS/Lares"), "utf8")).toBe("original");
  expect(readFileSync(join(path, "Contents/Resources/Lares.icns"), "utf8")).toBe("icon");
  expect(JSON.parse(readFileSync(join(path, "Contents/Resources/vault.json"), "utf8")).vault).toBe(vault);
});

test("the name comes from the manifest by default and an unreadable manifest means the default", async () => {
  const { home, vault, binary } = fixture();
  expect(manifestAppName(vault)).toBe("Lares");
  write(vault, ".lares/manifest.yaml", "dashboard:\n  app_name: Notes\n");
  expect(manifestAppName(vault)).toBe("Notes");
  expect(appLocation(vault, home).path).toBe(join(home, "Applications", "Notes.app"));
  expect(await installMacApp(vault, binary, async () => 0, home)).toBe(join(home, "Applications", "Notes.app"));
  write(vault, ".lares/manifest.yaml", "dashboard: [unclosed\n");
  expect(manifestAppName(vault)).toBe("Lares");
});

test("names that could leave Applications or hide the bundle fall back to the default", () => {
  for (const bad of ["", " Lares", "../Escape", "a/b", "a\\b", "a:b", ".hidden", "new\nline", "x".repeat(65), 7, null])
    expect(bundleName(bad)).toBe("Lares");
  for (const good of ["Notes", "Home Base", "Bureau d'été", "笔记"]) expect(bundleName(good)).toBe(good);
});

test("markup in a name is escaped in the property list", async () => {
  const { home, vault, binary } = fixture();
  const path = await installMacApp(vault, binary, async () => 0, home, `R&D <1> "x" 'y'`);
  expect(plistOf(path)).toContain("<string>R&amp;D &lt;1&gt; &quot;x&quot; &apos;y&apos;</string>");
});

test("a rename moves the managed bundle after verifying its signature and leaves foreign apps alone", async () => {
  const { home, vault, app, binary } = fixture();
  const calls: string[] = [];
  const run = async (cmd: readonly string[]) => {
    calls.push(cmd.join(" "));
    return 0;
  };
  await installMacApp(vault, binary, run, home);
  const application = join(home, "Applications");
  write(application, "Foreign.app/Contents/MacOS/applet", "keep me");
  write(
    application,
    "Lares Other.app/Contents/Resources/vault.json",
    JSON.stringify({ format: "lares-macos-v1", vault: "/elsewhere" }),
  );
  calls.length = 0;
  expect(appLocation(vault, home, "Notes")).toEqual({
    path: join(application, "Notes.app"),
    managed: true,
    installed: app,
  });
  write(vault, "binary", "updated");
  const path = await installMacApp(vault, binary, run, home, "Notes");
  expect(path).toBe(join(application, "Notes.app"));
  expect(calls[0]).toBe(`/usr/bin/codesign --verify --strict ${app}`);
  expect(existsSync(app)).toBe(false);
  expect(readFileSync(join(path, "Contents/MacOS/Lares"), "utf8")).toBe("updated");
  expect(apps(home)).toEqual(["Foreign.app", "Lares Other.app", "Notes.app"]);
  expect(readFileSync(join(application, "Foreign.app/Contents/MacOS/applet"), "utf8")).toBe("keep me");
  expect(appLocation(vault, home, "Notes")).toEqual({ path, managed: true, installed: path });
  // Back to the default name moves it again.
  expect(await installMacApp(vault, binary, run, home, "Lares")).toBe(app);
  expect(apps(home)).toEqual(["Foreign.app", "Lares Other.app", "Lares.app"]);
});

test("a rename never proceeds past an unverifiable or modified previous bundle", async () => {
  const { home, vault, app, binary } = fixture();
  await installMacApp(vault, binary, async () => 0, home);
  const verifyFails = async (cmd: readonly string[]) => (cmd.includes("--verify") ? 1 : 0);
  await expect(installMacApp(vault, binary, verifyFails, home, "Notes")).rejects.toThrow("Cannot verify");
  expect(apps(home)).toEqual(["Lares.app"]);
  write(app, "personal", "extra");
  await expect(installMacApp(vault, binary, async () => 0, home, "Notes")).rejects.toThrow("Unexpected files");
  expect(apps(home)).toEqual(["Lares.app"]);
  expect(readFileSync(join(app, "personal"), "utf8")).toBe("extra");
});

test("a signing failure during a rename leaves the previous app and no new one", async () => {
  const { home, vault, app, binary } = fixture();
  await installMacApp(vault, binary, async () => 0, home);
  await expect(
    installMacApp(vault, binary, async (cmd) => (cmd.includes("--sign") ? 1 : 0), home, "Notes"),
  ).rejects.toThrow("sign");
  expect(apps(home)).toEqual(["Lares.app"]);
  expect(readFileSync(join(app, "Contents/MacOS/Lares"), "utf8")).toBe("original");
});

test("a foreign app at the new name blocks the rename and nothing is removed", async () => {
  const { home, vault, app, binary } = fixture();
  await installMacApp(vault, binary, async () => 0, home);
  write(join(home, "Applications"), "Notes.app/Contents/MacOS/applet", "keep me");
  await expect(installMacApp(vault, binary, async () => 0, home, "Notes")).rejects.toThrow("Refusing to overwrite");
  expect(apps(home)).toEqual(["Lares.app", "Notes.app"]);
  expect(readFileSync(join(home, "Applications/Notes.app/Contents/MacOS/applet"), "utf8")).toBe("keep me");
  expect(readFileSync(join(app, "Contents/MacOS/Lares"), "utf8")).toBe("original");
});

test("a custom name used by another vault's app gets a stable alternate name", async () => {
  const { home, vault, binary } = fixture();
  const other = join(dirname(vault), "Other vault");
  mkdirSync(other);
  write(other, ".lares/app/desktop/src-tauri/icons/Lares.icns", "icon");
  write(other, ".lares/app/cli/src/dashboard-allow.ts", 'console.log("test");');
  write(other, "binary", "other");
  const ok = async () => 0;
  const theirs = await installMacApp(other, join(other, "binary"), ok, home, "Notes");
  expect(theirs).toBe(join(home, "Applications", "Notes.app"));
  const mine = await installMacApp(vault, binary, ok, home, "Notes");
  expect(mine).not.toBe(theirs);
  expect(mine).toMatch(/Notes [0-9a-f]{16}\.app$/);
  expect(idOf(mine)).not.toBe(idOf(theirs));
  expect(await installMacApp(vault, binary, ok, home, "Notes")).toBe(mine);
  expect(readFileSync(join(theirs, "Contents/MacOS/Lares"), "utf8")).toBe("other");
});

test("owner icon is opt-in and an invalid replacement preserves the managed app", async () => {
  const { home, vault, binary, app } = fixture();
  const run = async () => 0;
  const icon = join(app, "Contents/Resources/Lares.icns");
  write(vault, "custom/ui/App.icns", "invalid");
  await installMacApp(vault, binary, run, home);
  expect(readFileSync(icon, "utf8")).toBe("icon");
  write(vault, ".lares/manifest.yaml", "dashboard: { custom_icon: true }\n");
  await expect(installMacApp(vault, binary, run, home)).rejects.toThrow("App.icns");
  expect(readFileSync(icon, "utf8")).toBe("icon");
  const bytes = "icns\x00\x00\x00\x10test\x00\x00\x00\x08";
  write(vault, "custom/ui/App.icns", bytes);
  await installMacApp(vault, binary, run, home);
  expect(readFileSync(icon, "utf8")).toBe(bytes);
});

test("two brains install and update independently with separate Dock names, icons and bindings", async () => {
  const { home, vault, app, binary } = fixture();
  const run = async () => 0;
  await installMacApp(vault, binary, run, home);
  const work = join(dirname(vault), "work");
  const icon = "icns\x00\x00\x00\x10test\x00\x00\x00\x08";
  write(work, ".lares/manifest.yaml", "dashboard: { app_name: Lares Work, custom_icon: true }\n");
  write(work, "custom/ui/App.icns", icon);
  write(work, ".lares/app/cli/src/dashboard-allow.ts", 'console.log("test");');
  write(work, "binary", "work");
  const workApp = await installMacApp(work, join(work, "binary"), run, home);
  expect(workApp).toBe(join(home, "Applications", "Lares Work.app"));
  expect(plistOf(workApp)).toContain("<key>CFBundleDisplayName</key><string>Lares Work</string>");
  expect(idOf(workApp)).toBeDefined();
  expect(idOf(workApp)).not.toBe(idOf(app));
  write(work, "binary", "work update");
  await installMacApp(work, join(work, "binary"), run, home);
  await installMacApp(vault, binary, run, home);
  expect(apps(home)).toEqual(["Lares Work.app", "Lares.app"]);
  for (const [bundle, root, title, image, executable] of [
    [app, vault, "Lares", "icon", "original"],
    [workApp, work, "Lares Work", icon, "work update"],
  ] as const) {
    const resources = join(bundle, "Contents/Resources");
    expect(JSON.parse(readFileSync(join(resources, "vault.json"), "utf8"))).toMatchObject({
      format: "lares-macos-v1",
      vault: root,
      title,
    });
    expect(readFileSync(join(resources, "Lares.icns"), "utf8")).toBe(image);
    expect(readFileSync(join(bundle, "Contents/MacOS/Lares"), "utf8")).toBe(executable);
    expect(appLocation(root, home).installed).toBe(bundle);
  }
});
