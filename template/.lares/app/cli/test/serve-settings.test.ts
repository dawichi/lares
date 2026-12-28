/**
 * The dashboard's settings file in web mode (spec/ui.md, Settings): the shared cases (same JSON as the Rust
 * crate), the folder it lives in, and the API: token required, PUT only for settings, nothing in the vault.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HIDEABLE_PAGES, SETTINGS_ALLOW, SETTINGS_MAX_BYTES, SETTINGS_MAX_ENTRIES } from "@lares/core";
import { startServer, TOKEN_HEADER } from "../src/serve/server.ts";
import {
  checkSettings,
  MAX_ENTRIES,
  MAX_SETTINGS_BYTES,
  readSettings,
  SETTINGS_FILE,
  settingsDir,
  writeSettings,
} from "../src/serve/settings.ts";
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
      cases: { name: string; text?: string; repeat?: number; repeatSegment?: number; ok: boolean }[];
    };
    const failures = suite.cases.filter((c) => {
      const text =
        c.repeat !== undefined
          ? `{${Array.from({ length: c.repeat }, (_, i) => `"k${i}":"v"`).join(",")}}`
          : c.repeatSegment !== undefined
            ? `{"b.0123456789abcdef.start":"areas/${"a".repeat(c.repeatSegment)}"}`
            : (c.text ?? "");
      return checkSettings(text).ok !== c.ok;
    });
    expect(failures.map((c) => c.name)).toEqual([]);
    expect(suite.cases.length).toBeGreaterThan(40);
  });

  test("per-brain keys: the shared cases cover every hideable page, and the limits are the file's", () => {
    const suite = JSON.parse(readFileSync(SUITE, "utf8")) as { cases: { name: string; text?: string }[] };
    const all = suite.cases.find((c) => c.name === "every hideable page");
    expect(all?.text).toBe(`{"b.0123456789abcdef.hide":"${HIDEABLE_PAGES.join(",")}"}`);
    expect(MAX_SETTINGS_BYTES).toBe(SETTINGS_MAX_BYTES);
    expect(MAX_ENTRIES).toBe(SETTINGS_MAX_ENTRIES);
  });

  test("a brain's entries are accepted next to the preferences, and nothing else is let in with them", () => {
    const ok = '{"theme":"dark","b.0123456789abcdef.hide":"agenda","b.0123456789abcdef.start":"areas/health/charts"}';
    expect(checkSettings(ok)).toEqual({ ok: true, text: ok });
    expect(checkSettings('{"b.0123456789abcdef.hide":"agenda","b.nope":"x"}').ok).toBe(false);
    expect(checkSettings('{"b.0123456789abcdef.hide":"agenda","colour":"red"}').ok).toBe(false);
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

describe("a settings file that can't be used is not read as empty", () => {
  const dirFor = (name: string) => {
    const dir = join(temp, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const choices =
    '{"theme":"dark","sidebar":"collapsed","b.0123456789abcdef.zoom":"130","b.fedcba9876543210.hide":"agenda"}';

  test("only a missing file is empty", () => {
    expect(readSettings(join(temp, "never-created"))).toBe("{}");
    const dir = dirFor("empty-file");
    writeFileSync(join(dir, SETTINGS_FILE), "");
    // A file that exists is returned as it is: the caller refuses what isn't a settings object.
    expect(readSettings(dir)).toBe("");
  });

  test("an oversized file is an error and stays as it is; the limit itself is allowed", () => {
    const dir = dirFor("oversized");
    const path = join(dir, SETTINGS_FILE);
    const atLimit = choices + " ".repeat(MAX_SETTINGS_BYTES - choices.length);
    writeFileSync(path, atLimit);
    expect(readSettings(dir)).toBe(atLimit);
    writeFileSync(path, `${atLimit} `);
    expect(() => readSettings(dir)).toThrow(`larger than ${MAX_SETTINGS_BYTES} bytes`);
    try {
      readSettings(dir);
    } catch (error) {
      expect((error as Error).message).not.toContain(dir);
    }
    expect(readFileSync(path, "utf8")).toBe(`${atLimit} `);
  });

  test("a file that is not UTF-8 text, or not a file, is an error", () => {
    const dir = dirFor("not-usable");
    const path = join(dir, SETTINGS_FILE);
    writeFileSync(path, Buffer.from([0x7b, 0xff, 0xfe, 0x7d]));
    expect(() => readSettings(dir)).toThrow("not UTF-8 text");
    rmSync(path);
    mkdirSync(path);
    expect(() => readSettings(dir)).toThrow("not a regular file");
    // The config folder itself is a file.
    const blocked = join(dir, "blocked");
    writeFileSync(blocked, "x");
    expect(() => readSettings(blocked)).toThrow("can't be read");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a file the system refuses is an error", () => {
    const dir = dirFor("refused");
    const path = join(dir, SETTINGS_FILE);
    writeFileSync(path, choices);
    chmodSync(path, 0o000);
    try {
      expect(() => readSettings(dir)).toThrow("can't be read");
    } finally {
      chmodSync(path, 0o600);
    }
    expect(readSettings(dir)).toBe(choices);
  });

  test("GET /api/settings answers with the clear error, not with {}, and the file is not touched", async () => {
    const dir = dirFor("api-oversized");
    const path = join(dir, SETTINGS_FILE);
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map(), settingsDir: dir });
    try {
      const url = `http://127.0.0.1:${server.port}/api/settings`;
      const auth = { [TOKEN_HEADER]: server.token };
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: "{}" });
      const big = choices + " ".repeat(MAX_SETTINGS_BYTES);
      writeFileSync(path, big);
      const refused = await fetch(url, { headers: auth });
      expect(refused.status).toBe(500);
      const body = (await refused.json()) as { message: string };
      expect(body.message).toContain("the settings file can't be read");
      expect(body.message).not.toContain(dir);
      expect(readFileSync(path, "utf8")).toBe(big);
    } finally {
      server.stop();
    }
  });
});

describe("settings API", () => {
  const json = { "Content-Type": "application/json" };

  test("token required; PUT saves checked settings outside the vault", async () => {
    const dir = join(temp, "api");
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map(), settingsDir: dir });
    try {
      const url = `http://127.0.0.1:${server.port}/api/settings`;
      const auth = { [TOKEN_HEADER]: server.token };
      expect((await fetch(url)).status).toBe(401);
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: "{}" });
      const saved = await fetch(url, {
        method: "PUT",
        headers: { ...auth, ...json },
        body: '{"theme":"dark","agenda_range":"90"}',
      });
      expect(saved.status).toBe(200);
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({
        text: '{"theme":"dark","agenda_range":"90"}',
      });
      const brain =
        '{"theme":"dark","b.0123456789abcdef.hide":"agenda,views","b.0123456789abcdef.start":"areas/health"}';
      expect((await fetch(url, { method: "PUT", headers: { ...auth, ...json }, body: brain })).status).toBe(200);
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: brain });
      const bad = await fetch(url, {
        method: "PUT",
        headers: { ...auth, ...json },
        body: '{"b.0123456789abcdef.hide":"settings"}',
      });
      expect(bad.status).toBe(400);
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: brain });
      await fetch(url, { method: "PUT", headers: { ...auth, ...json }, body: '{"theme":"dark","agenda_range":"90"}' });
      expect(readFileSync(join(dir, SETTINGS_FILE), "utf8")).toBe('{"theme":"dark","agenda_range":"90"}');
      const charset = await fetch(url, {
        method: "PUT",
        headers: { ...auth, "Content-Type": "application/json; charset=utf-8" },
        body: '{"theme":"light"}',
      });
      expect(charset.status).toBe(200);
    } finally {
      server.stop();
    }
  });

  test("every rejection leaves the file unchanged: token, Host, Origin, cross-site, content type, keys, values", async () => {
    const dir = join(temp, "reject");
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map(), settingsDir: dir });
    try {
      const url = `http://127.0.0.1:${server.port}/api/settings`;
      const auth = { [TOKEN_HEADER]: server.token };
      const put = (headers: Record<string, string>, body = '{"theme":"dark"}') =>
        fetch(url, { method: "PUT", headers, body }).then((r) => r.status);
      expect(await put({ ...auth, ...json }, '{"theme":"light"}')).toBe(200);
      const cases: [string, Record<string, string>, string, number][] = [
        ["no token", { ...json }, '{"theme":"dark"}', 401],
        ["wrong token", { [TOKEN_HEADER]: "0".repeat(64), ...json }, '{"theme":"dark"}', 401],
        ["foreign Host", { ...auth, ...json, Host: "attacker.example" }, '{"theme":"dark"}', 421],
        ["cross Origin", { ...auth, ...json, Origin: "http://attacker.example" }, '{"theme":"dark"}', 403],
        ["cross-site fetch", { ...auth, ...json, "Sec-Fetch-Site": "cross-site" }, '{"theme":"dark"}', 403],
        ["no content type", { ...auth }, '{"theme":"dark"}', 415],
        ["a form", { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, '{"theme":"dark"}', 415],
        ["plain text", { ...auth, "Content-Type": "text/plain" }, '{"theme":"dark"}', 415],
        ["multipart", { ...auth, "Content-Type": "multipart/form-data; boundary=x" }, '{"theme":"dark"}', 415],
        ["unknown key", { ...auth, ...json }, '{"colour":"red"}', 400],
        ["value not on the list", { ...auth, ...json }, '{"theme":"neon"}', 400],
        ["not JSON", { ...auth, ...json }, "theme=dark", 400],
      ];
      const results = await Promise.all(cases.map(async ([name, h, body]) => [name, await put(h, body)] as const));
      expect(results).toEqual(cases.map(([name, , , status]) => [name, status] as const));
      expect(readFileSync(join(dir, SETTINGS_FILE), "utf8")).toBe('{"theme":"light"}');
      const other = await fetch(`http://127.0.0.1:${server.port}/api/read?path=x.md`, {
        method: "PUT",
        headers: { ...auth, ...json },
      });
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
      await fetch(url, { method: "PUT", headers: { ...auth, ...json }, body: '{"theme":"light"}' });
      expect(await (await fetch(url, { headers: auth })).json()).toEqual({ text: '{"theme":"light"}' });
    } finally {
      server.stop();
    }
  });
});

test("the desktop app's allow-list file is the same list as core's", () => {
  const file = readFileSync(join(import.meta.dir, "../../desktop/vault-access/src/settings-allow.txt"), "utf8");
  const parsed = Object.fromEntries(
    file
      .trim()
      .split("\n")
      .map((line) => {
        const [key, values] = line.split("=");
        return [key, (values ?? "").split("|")];
      }),
  );
  expect(parsed).toEqual(Object.fromEntries(Object.entries(SETTINGS_ALLOW).map(([k, v]) => [k, [...v]])));
});
