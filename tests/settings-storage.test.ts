/**
 * The settings file as the dashboard's saver meets it: the real `lares serve` storage (`readSettings`,
 * `checkSettings`, `writeSettings`) in a temporary folder, fake preferences only. A file that is there but can't be
 * read must never be treated as empty, or the next change would save over it and drop every brain's choices. The
 * Rust side of the same rule runs in `desktop/vault-access/tests/settings_conformance.rs`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkSettings,
  readSettings,
  SETTINGS_FILE,
  writeSettings,
} from "../template/.lares/app/cli/src/serve/settings.ts";
import {
  brainChange,
  createSettingsSaver,
  preferenceChange,
  type SettingsStore,
  sidebarChange,
} from "../template/.lares/app/desktop/ui/src/lib/local-settings.ts";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "lares-settings-storage-")));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const A = "0123456789abcdef";
const B = "fedcba9876543210";

/** The store the dashboard sees in web mode, with the server's own checks and storage underneath. */
function realStore(dir: string): SettingsStore {
  return {
    read: async () => readSettings(dir),
    write: async (text) => {
      const checked = checkSettings(text);
      if (!checked.ok) throw new Error(checked.message);
      writeSettings(dir, checked.text);
    },
  };
}

const folder = (name: string) => {
  const dir = join(temp, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

describe("saving through the real settings storage", () => {
  test("an absent file is empty: the first change creates it", async () => {
    const dir = join(temp, "first-run");
    expect(await createSettingsSaver(realStore(dir))(preferenceChange("theme", "dark"))).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(join(dir, SETTINGS_FILE), "utf8"))).toEqual({ theme: "dark", sidebar: "expanded" });
  });

  test("changes keep every brain's zoom, start page and hidden pages", async () => {
    const dir = folder("keeps-zoom");
    const original = `{"theme":"light","b.${A}.zoom":"130","b.${A}.start":"agenda","b.${B}.hide":"views","b.${B}.zoom":"70"}`;
    writeFileSync(join(dir, SETTINGS_FILE), original);
    const save = createSettingsSaver(realStore(dir));
    expect(await save(preferenceChange("theme", "dark"))).toEqual({ ok: true });
    expect(await save(sidebarChange(false))).toEqual({ ok: true });
    expect(await save(brainChange(B, { hidden: ["agenda"] }))).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(join(dir, SETTINGS_FILE), "utf8"))).toEqual({
      theme: "dark",
      sidebar: "collapsed",
      [`b.${A}.zoom`]: "130",
      [`b.${A}.start`]: "agenda",
      [`b.${B}.hide`]: "agenda",
      [`b.${B}.zoom`]: "70",
    });
  });

  test("an oversized file is not saved over, and the error says why", async () => {
    const dir = folder("oversized");
    const path = join(dir, SETTINGS_FILE);
    const big = `{"theme":"dark","b.${A}.zoom":"130"}${" ".repeat(5000)}`;
    writeFileSync(path, big);
    const result = await createSettingsSaver(realStore(dir))(brainChange(B, { zoom: 90 }));
    expect(result).toMatchObject({ ok: false, reason: "read" });
    expect(result.ok ? "" : result.message).toContain("larger than 4096 bytes");
    expect(readFileSync(path, "utf8")).toBe(big);
  });

  test("a file that isn't text or isn't a file is not saved over", async () => {
    const dir = folder("unusable");
    const path = join(dir, SETTINGS_FILE);
    const bytes = Buffer.from([0x7b, 0xff, 0xfe, 0x7d]);
    writeFileSync(path, bytes);
    expect(await createSettingsSaver(realStore(dir))(preferenceChange("theme", "dark"))).toMatchObject({
      ok: false,
      reason: "read",
    });
    expect(readFileSync(path).equals(bytes)).toBe(true);
    rmSync(path);
    mkdirSync(path);
    expect(await createSettingsSaver(realStore(dir))(preferenceChange("theme", "dark"))).toMatchObject({
      ok: false,
      reason: "read",
    });
  });

  test("once the file can be read again, the next change builds on what it holds", async () => {
    const dir = folder("recovers");
    const path = join(dir, SETTINGS_FILE);
    const choices = `{"theme":"light","b.${A}.zoom":"130"}`;
    writeFileSync(path, choices + " ".repeat(5000));
    const save = createSettingsSaver(realStore(dir));
    expect(await save(preferenceChange("theme", "dark"))).toMatchObject({ ok: false, reason: "read" });
    writeFileSync(path, choices);
    expect(await save(preferenceChange("theme", "dark"))).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      theme: "dark",
      sidebar: "expanded",
      [`b.${A}.zoom`]: "130",
    });
  });
});
