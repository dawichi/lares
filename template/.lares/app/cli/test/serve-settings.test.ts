/**
 * The dashboard's settings file in web mode (spec/ui.md, Settings): the shared cases (same JSON as the Rust
 * crate), the folder it lives in, and the API: token required, PUT only for settings, nothing in the vault.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, TOKEN_HEADER } from "../src/serve/server.ts";
import { checkSettings, readSettings, SETTINGS_FILE, settingsDir, writeSettings } from "../src/serve/settings.ts";
import { fullVault } from "./git-vault.ts";

const SUITE = join(import.meta.dir, "../../../../../fixtures/conformance/settings.json");
const temp = realpathSync(mkdtempSync(join(tmpdir(), "lares-settings-")));
const vault = fullVault();
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
  vault.cleanup();
});

describe("settings rules", () => {
  test("every shared case gives the Rust answer", () => {
    const suite = JSON.parse(readFileSync(SUITE, "utf8")) as {
      cases: { name: string; text?: string; repeat?: number; ok: boolean }[];
    };
    const failures = suite.cases.filter((c) => {
      const text =
        c.repeat !== undefined
          ? `{${Array.from({ length: c.repeat }, (_, i) => `"k${i}":"v"`).join(",")}}`
          : (c.text ?? "");
      return checkSettings(text).ok !== c.ok;
    });
    expect(failures.map((c) => c.name)).toEqual([]);
  });

  test("the folder is Tauri's app config folder on each platform", () => {
    expect(settingsDir({ HOME: "/Users/r" }, "darwin")).toBe("/Users/r/Library/Application Support/lares.dashboard");
    expect(settingsDir({ HOME: "/home/r" }, "linux")).toBe("/home/r/.config/lares.dashboard");
    expect(settingsDir({ HOME: "/home/r", XDG_CONFIG_HOME: "/cfg" }, "linux")).toBe("/cfg/lares.dashboard");
    expect(settingsDir({ APPDATA: "C:/Users/r/AppData/Roaming" }, "win32")).toBe(
      join("C:/Users/r/AppData/Roaming", "lares.dashboard"),
    );
    expect(settingsDir({}, "linux")).toBeNull();
  });

  test("write then read replaces the file atomically", () => {
    const dir = join(temp, "files");
    expect(readSettings(dir)).toBe("{}");
    writeSettings(dir, '{"theme":"dark"}');
    writeSettings(dir, '{"theme":"light"}');
    expect(readSettings(dir)).toBe('{"theme":"light"}');
    expect(readdirSync(dir)).toEqual([SETTINGS_FILE]);
  });
});

describe("settings API", () => {
  test("token required; PUT saves checked settings outside the vault; bad settings are refused", async () => {
    const dir = join(temp, "api");
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map(), settingsDir: dir });
    try {
      const url = `http://127.0.0.1:${server.port}/api/settings`;
      const auth = { [TOKEN_HEADER]: server.token };
      expect((await fetch(url)).status).toBe(401);
      expect((await fetch(url, { method: "PUT", body: "{}" })).status).toBe(401);
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: "{}" });
      const saved = await fetch(url, { method: "PUT", headers: auth, body: '{"theme":"dark","agenda_range":"90"}' });
      expect(saved.status).toBe(200);
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({
        text: '{"theme":"dark","agenda_range":"90"}',
      });
      expect(readFileSync(join(dir, SETTINGS_FILE), "utf8")).toBe('{"theme":"dark","agenda_range":"90"}');
      const bad = await fetch(url, { method: "PUT", headers: auth, body: '{"theme":"../../x"}' });
      expect(bad.status).toBe(400);
      expect(readFileSync(join(dir, SETTINGS_FILE), "utf8")).toBe('{"theme":"dark","agenda_range":"90"}');
      const other = await fetch(`http://127.0.0.1:${server.port}/api/read?path=x.md`, { method: "PUT", headers: auth });
      expect(other.status).toBe(405);
    } finally {
      server.stop();
    }
  });

  test("without a settings folder, settings last for the run only", async () => {
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map(), settingsDir: null });
    try {
      const url = `http://127.0.0.1:${server.port}/api/settings`;
      const auth = { [TOKEN_HEADER]: server.token };
      await fetch(url, { method: "PUT", headers: auth, body: '{"theme":"light"}' });
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: '{"theme":"light"}' });
    } finally {
      server.stop();
    }
  });
});
