/** Per-user macOS installation. The app executable is the dashboard itself. */

import { createHash } from "node:crypto";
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
import { appDisplayName, MANIFEST_PATH, parseYamlMapping } from "@lares/core";
import type { ForegroundRunner } from "./dashboard.ts";
import { safeLocation } from "./evolution-files.ts";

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

export async function installedAppCurrent(app: string, binary: string, run: ForegroundRunner): Promise<boolean> {
  try {
    const binding = JSON.parse(readFileSync(join(app, BINDING), "utf8"));
    const digest = createHash("sha256").update(readFileSync(binary)).digest("hex");
    return binding.binaryHash === digest && (await run(["/usr/bin/codesign", "--verify", "--strict", app], app)) === 0;
  } catch {
    return false;
  }
}

const DEFAULT_NAME = "Lares";

/**
 * The name becomes a folder name in ~/Applications and a plist string, so anything that could leave that folder,
 * hide the bundle or confuse Launch Services falls back to the default. The core already normalizes the manifest
 * value; this is the last line of defense at the file-system edge.
 */
export function bundleName(name: unknown): string {
  if (typeof name !== "string" || name !== name.trim() || name === "" || name.length > 64) return DEFAULT_NAME;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is rejected
  if (name.startsWith(".") || /[/\\:\u0000-\u001f\u007f]/.test(name)) return DEFAULT_NAME;
  return name;
}

/** The name the manifest asks for (`dashboard.app_name`), read fresh. A missing or unreadable manifest means the default. */
export function manifestAppName(vault: string): string {
  try {
    const parsed = parseYamlMapping(readFileSync(join(vault, MANIFEST_PATH), "utf8"));
    return bundleName(parsed.ok ? appDisplayName(parsed.value) : DEFAULT_NAME);
  } catch {
    return DEFAULT_NAME;
  }
}

/** The `.app` bundles in a folder that Lares installed for this vault, wherever the name put them. */
function installedFor(dir: string, vault: string): string[] {
  try {
    return readdirSync(dir)
      .filter((entry) => entry.endsWith(".app") && owner(join(dir, entry)) === vault)
      .sort()
      .map((entry) => join(dir, entry));
  } catch {
    return [];
  }
}

/**
 * Where a vault's app goes (`path`) and where its managed copy is now (`installed`, absent on a first install).
 * They differ only after the manifest's app name changed: a reinstall then moves the managed bundle to the new name.
 * A bundle that Lares did not install for this vault is never `installed`; a second vault, or a different name that
 * collides with another vault's app, gets its own stable name and Launch Services identity.
 */
export function appLocation(root: string, home = homedir(), name: string = manifestAppName(realpathSync(root))) {
  const vault = realpathSync(root);
  const dir = join(home, "Applications");
  const label = bundleName(name);
  const primary = join(dir, `${label}.app`);
  const alternate = join(dir, `${label} ${id(vault)}.app`);
  const first = owner(primary);
  const path = first === vault ? primary : owner(alternate) === vault || first !== null ? alternate : primary;
  const installed = owner(path) === vault ? path : installedFor(dir, vault)[0];
  return { path, managed: installed !== undefined, ...(installed === undefined ? {} : { installed }) };
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

function plist(vault: string, name: string): string {
  const label = escapeXml(name);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Lares</string>
<key>CFBundleIdentifier</key><string>dev.lares.dashboard.v${id(vault)}</string>
<key>CFBundleName</key><string>${label}</string>
<key>CFBundleDisplayName</key><string>${label}</string>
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

/** An explicitly selected, owner-supplied icon stays outside the framework. */
function installIcon(vault: string, destination: string) {
  const manifest = join(vault, MANIFEST_PATH);
  const parsed = exists(manifest) ? parseYamlMapping(readFileSync(manifest, "utf8")) : null;
  const dashboard = parsed?.ok ? (parsed.value["dashboard"] as Record<string, unknown> | undefined) : undefined;
  if (dashboard?.["custom_icon"] !== true) {
    copyFileSync(join(vault, ".lares/app/desktop/src-tauri/icons/Lares.icns"), destination);
    return;
  }
  const path = safeLocation(vault, "custom/ui/App.icns");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.size < 16 || file.size > 8 * 1024 * 1024)
    throw new Error("Provide a regular custom/ui/App.icns file up to 8 MiB or disable dashboard.custom_icon.");
  const bytes = readFileSync(path);
  if (bytes.toString("utf8", 0, 4) !== "icns" || bytes.readUInt32BE(4) !== bytes.length)
    throw new Error("Invalid ICNS header in custom/ui/App.icns.");
  writeFileSync(destination, bytes);
}

export async function installMacApp(
  root: string,
  binary: string,
  run: ForegroundRunner,
  home = homedir(),
  name?: string,
): Promise<string> {
  const vault = realpathSync(root);
  const label = bundleName(name ?? manifestAppName(vault));
  const { path, installed } = appLocation(vault, home, label);
  const dir = join(home, "Applications");
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw new Error("Expected a regular Applications directory.");
  const verify = async (app: string) => {
    if ((await run(["/usr/bin/codesign", "--verify", "--strict", app], dir)) !== 0)
      throw new Error(`Cannot verify ${app}. Leave it intact and check its signature.`);
  };
  // Only a bundle that this vault's binding names is ever replaced or renamed, and only after its signature verifies.
  if (exists(path) && owner(path) !== vault)
    throw new Error(`Refusing to overwrite ${path}. Move the existing app aside and retry.`);
  if (installed !== undefined) {
    checkContents(installed);
    await verify(installed);
  }
  const stage = mkdtempSync(join(dir, ".lares-install-"));
  const app = join(stage, "next.app");
  const old = join(stage, "previous.app");
  let keep = false;
  try {
    const resources = join(app, "Contents/Resources");
    mkdirSync(resources, { recursive: true });
    mkdirSync(join(app, "Contents/MacOS"));
    copyFileSync(binary, join(app, "Contents/MacOS/Lares"));
    installIcon(vault, join(resources, "Lares.icns"));
    writeFileSync(join(app, "Contents/Info.plist"), plist(vault, label));
    writeFileSync(
      join(app, BINDING),
      JSON.stringify({
        format: FORMAT,
        vault,
        bun: process.execPath,
        title: label,
        binaryHash: createHash("sha256").update(readFileSync(binary)).digest("hex"),
      }),
      {
        mode: 0o600,
      },
    );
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
      throw new Error(`Could not sign ${label}.app.`);
    await verify(app);
    if (installed !== undefined) {
      if (owner(installed) !== vault) throw new Error("App changed during installation.");
      checkContents(installed);
      renameSync(installed, old);
    }
    try {
      if (exists(path)) throw new Error(`An app already exists at ${path}.`);
      renameSync(app, path);
    } catch (error) {
      if (installed !== undefined) {
        keep = true;
        if (exists(installed)) throw new Error(`App location changed. Recover the previous app from ${old}.`);
        renameSync(old, installed);
        keep = false;
      }
      throw error;
    }
    return path;
  } finally {
    if (!keep) rmSync(stage, { recursive: true, force: true });
  }
}
