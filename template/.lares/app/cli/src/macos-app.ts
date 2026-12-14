/** Per-user macOS installation. The app executable is the dashboard itself. */
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import type { ForegroundRunner } from "./dashboard.ts";

const FORMAT = "lares-macos-v1";
const BINDING = "Contents/Resources/vault.json";
const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const id = (vault: string) => new Bun.CryptoHasher("sha256").update(vault).digest("hex").slice(0, 16);

function owner(path: string): string | null {
  try {
    for (const dir of [path, join(path, "Contents"), join(path, "Contents/Resources")])
      if (!lstatSync(dir).isDirectory()) return null;
    const binding = join(path, BINDING);
    if (!lstatSync(binding).isFile()) return null;
    const data = JSON.parse(readFileSync(binding, "utf8"));
    return data.format === FORMAT && typeof data.vault === "string" ? data.vault : null;
  } catch {
    return null;
  }
}

/** A second vault gets its own stable name and Launch Services identity. */
export function appLocation(root: string, home = homedir()) {
  const vault = realpathSync(root);
  const dir = join(home, "Applications");
  const primary = join(dir, "Lares.app");
  const alternate = join(dir, `Lares ${id(vault)}.app`);
  const first = owner(primary);
  const path = first === vault ? primary : owner(alternate) === vault || first !== null ? alternate : primary;
  return { path, managed: owner(path) === vault };
}

function plist(vault: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Lares</string>
<key>CFBundleIdentifier</key><string>dev.lares.dashboard.v${id(vault)}</string>
<key>CFBundleName</key><string>Lares</string>
<key>CFBundleIconFile</key><string>Lares.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>`;
}

// Refuse to discard additions, replaced resources or any unrecognized bundle.
function checkContents(path: string) {
  const expected = new Set([
    "Contents",
    "Contents/Info.plist",
    "Contents/MacOS",
    "Contents/MacOS/Lares",
    "Contents/Resources",
    BINDING,
    "Contents/Resources/Lares.icns",
    "Contents/Resources/allow.js",
    "Contents/_CodeSignature",
    "Contents/_CodeSignature/CodeResources",
  ]);
  for (const name of readdirSync(path, { recursive: true, encoding: "utf8" })) {
    if (!expected.has(name.split(sep).join("/")) || lstatSync(join(path, name)).isSymbolicLink())
      throw new Error(`Unexpected files in ${path}. Move it aside before reinstalling.`);
  }
}

export async function installMacApp(
  root: string,
  binary: string,
  run: ForegroundRunner,
  home = homedir(),
): Promise<string> {
  const vault = realpathSync(root);
  const { path, managed } = appLocation(vault, home);
  const dir = join(home, "Applications");
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw new Error("Expected a regular Applications directory.");
  const verify = async (app: string) => {
    if ((await run(["/usr/bin/codesign", "--verify", "--strict", app], dir)) !== 0)
      throw new Error(`Cannot verify ${app}. Leave it intact and check its signature.`);
  };
  if (exists(path)) {
    if (!managed) throw new Error(`Refusing to overwrite ${path}. Move the existing app aside and retry.`);
    checkContents(path);
    await verify(path);
  }
  const stage = mkdtempSync(join(dir, ".lares-install-"));
  const app = join(stage, "Lares.app");
  const old = join(stage, "previous.app");
  let keep = false;
  try {
    const resources = join(app, "Contents/Resources");
    mkdirSync(resources, { recursive: true });
    mkdirSync(join(app, "Contents/MacOS"));
    copyFileSync(binary, join(app, "Contents/MacOS/Lares"));
    copyFileSync(join(vault, ".lares/app/desktop/src-tauri/icons/Lares.icns"), join(resources, "Lares.icns"));
    writeFileSync(join(app, "Contents/Info.plist"), plist(vault));
    writeFileSync(join(app, BINDING), JSON.stringify({ format: FORMAT, vault, bun: process.execPath }), {
      mode: 0o600,
    });
    const result = await Bun.build({
      entrypoints: [join(vault, ".lares/app/cli/src/dashboard-allow.ts")],
      target: "bun",
      packages: "bundle",
      minify: true,
    });
    if (!result.success || result.outputs.length !== 1 || !result.outputs[0])
      throw new Error("Failed to bundle the dashboard manifest reader.");
    await Bun.write(join(resources, "allow.js"), result.outputs[0]);
    if ((await run(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", app], dir)) !== 0)
      throw new Error("Could not sign Lares.app.");
    await verify(app);
    if (managed) {
      if (owner(path) !== vault) throw new Error("App changed during installation.");
      checkContents(path);
      renameSync(path, old);
    }
    try {
      if (exists(path)) throw new Error(`An app already exists at ${path}.`);
      renameSync(app, path);
    } catch (error) {
      if (managed) {
        keep = true;
        if (exists(path)) throw new Error(`App location changed. Recover the previous app from ${old}.`);
        renameSync(old, path);
        keep = false;
      }
      throw error;
    }
    return path;
  } finally {
    if (!keep) rmSync(stage, { recursive: true, force: true });
  }
}
