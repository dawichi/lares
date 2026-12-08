/**
 * The shared Git conformance suite (fixtures/conformance/vault-git.json, LARES-043), run against the TS module and
 * through `lares serve`. The Rust crate runs the same file in desktop/vault-access/tests/git_conformance.rs.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startServer, TOKEN_HEADER } from "../src/serve/server.ts";
import { AccessError, Vault } from "../src/serve/vault-access.ts";
import { commitFrom, gitCommit, gitDiff, gitLog, records, withoutPartialChar } from "../src/serve/vault-git.ts";

type Content = string | { readonly hex: string } | { readonly repeat: string; readonly count: number };
interface Step {
  readonly op: "commit" | "sign" | "branch" | "checkout" | "merge";
  readonly id?: string;
  readonly name?: string;
  readonly date?: string;
  readonly message?: string;
  readonly write?: Readonly<Record<string, Content>>;
  readonly delete?: readonly string[];
}
interface Case {
  readonly name: string;
  readonly op: "log" | "commit" | "diff";
  readonly root?: string;
  readonly allow?: readonly string[];
  readonly skip?: number;
  readonly limit?: number;
  readonly commit?: string;
  readonly path?: string;
  readonly result?: unknown;
  readonly patchBytes?: number;
  readonly truncated?: boolean;
  readonly error?: string;
  readonly message?: string;
}
interface Suite {
  readonly author: { readonly name: string; readonly email: string };
  readonly files: readonly { readonly path: string; readonly text: string; readonly executable?: boolean }[];
  readonly repositories: readonly { readonly dir: string; readonly steps: readonly Step[] }[];
  readonly gitFiles: readonly { readonly path: string; readonly text: string }[];
  readonly gitDirs: readonly string[];
  readonly hostileConfig: string;
  readonly cases: readonly Case[];
}

const SUITE = join(import.meta.dir, "../../../../../fixtures/conformance/vault-git.json");
const UNIX = process.platform !== "win32";

function bytes(content: Content): Buffer {
  if (typeof content === "string") return Buffer.from(content, "utf8");
  if ("hex" in content) return Buffer.from(content.hex, "hex");
  return Buffer.from(content.repeat.repeat(content.count), "utf8");
}

function put(path: string, data: Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

/** Builds the files and repositories; returns the temp folder and the commit ids by name. */
function build(suite: Suite): { root: string; ids: Map<string, string> } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-git-conformance-")));
  for (const file of suite.files) {
    put(join(root, file.path), bytes(file.text));
    if (file.executable === true) chmodSync(join(root, file.path), 0o755);
  }
  const ids = new Map<string, string>();
  for (const repo of suite.repositories) {
    const dir = join(root, repo.dir);
    mkdirSync(dir, { recursive: true });
    const git = (date: string, args: string[], stdin?: string): string => {
      const result = Bun.spawnSync(["git", ...args], {
        cwd: dir,
        env: {
          PATH: process.env["PATH"] ?? "",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_AUTHOR_NAME: suite.author.name,
          GIT_AUTHOR_EMAIL: suite.author.email,
          GIT_COMMITTER_NAME: suite.author.name,
          GIT_COMMITTER_EMAIL: suite.author.email,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
        ...(stdin !== undefined ? { stdin: Buffer.from(stdin) } : {}),
      });
      if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
      return result.stdout.toString().trim();
    };
    const date0 = "2026-11-30T09:00:00+00:00";
    git(date0, ["init", "-q", "-b", "main"]);
    for (const step of repo.steps) {
      const date = step.date ?? date0;
      if (step.op === "commit") {
        for (const [path, content] of Object.entries(step.write ?? {})) put(join(dir, path), bytes(content));
        for (const path of step.delete ?? []) rmSync(join(dir, path));
        git(date, ["add", "-A"]);
        git(date, ["commit", "-q", "--allow-empty", "-m", step.message ?? ""]);
        ids.set(step.id ?? "", git(date, ["rev-parse", "HEAD"]));
      } else if (step.op === "sign") {
        const head = git(date, ["cat-file", "commit", "HEAD"]);
        const at = head.indexOf("\n\n");
        const signed = `${head.slice(0, at)}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n -----END PGP SIGNATURE-----\n\n${head.slice(at + 2)}\n`;
        const oid = git(date, ["hash-object", "-t", "commit", "-w", "--stdin"], signed);
        git(date, ["update-ref", "HEAD", oid]);
        ids.set(step.id ?? "", oid);
      } else if (step.op === "branch") {
        git(date, ["checkout", "-q", "-b", step.name ?? ""]);
      } else if (step.op === "checkout") {
        git(date, ["checkout", "-q", step.name ?? ""]);
      } else {
        git(date, ["merge", "-q", "--no-ff", "-m", step.message ?? "", step.name ?? ""]);
        ids.set(step.id ?? "", git(date, ["rev-parse", "HEAD"]));
      }
    }
  }
  for (const file of suite.gitFiles) put(join(root, file.path), bytes(file.text));
  for (const dir of suite.gitDirs) mkdirSync(join(root, dir), { recursive: true });
  const config = join(root, "vault/.git/config");
  writeFileSync(
    config,
    readFileSync(config, "utf8") + suite.hostileConfig.replaceAll("{outside}", join(root, "outside")),
  );
  return { root, ids };
}

function substitute<T>(value: T, ids: ReadonlyMap<string, string>): T {
  let text = JSON.stringify(value);
  for (const [name, oid] of ids) text = text.replaceAll(`{${name}}`, oid);
  return JSON.parse(text) as T;
}

type Outcome = { readonly ok: unknown } | { readonly error: string; readonly message: string };

function judge(c: Case, outcome: Outcome): string | null {
  if (c.error === undefined && "ok" in outcome) {
    if (c.patchBytes !== undefined) {
      const diff = outcome.ok as { patch: string; truncated: boolean };
      const length = Buffer.byteLength(diff.patch, "utf8");
      if (length === c.patchBytes && diff.truncated === c.truncated) return null;
      return `${c.name}: ${length} bytes, truncated ${diff.truncated}`;
    }
    if (Bun.deepEquals(outcome.ok, c.result, true)) return null;
  } else if (
    c.error !== undefined &&
    "error" in outcome &&
    outcome.error === c.error &&
    (c.message === undefined || outcome.message === c.message)
  ) {
    return null;
  }
  return `${c.name}: got ${JSON.stringify(outcome).slice(0, 400)}`;
}

let suite: Suite;
let built: { root: string; ids: Map<string, string> };
beforeAll(async () => {
  suite = (await Bun.file(SUITE).json()) as Suite;
  if (UNIX) built = build(suite);
});
afterAll(() => {
  if (UNIX) rmSync(built.root, { recursive: true, force: true });
});

const cases = () => suite.cases.map((c) => substitute(c, built.ids));
const open = (c: Case) => Vault.open(join(built.root, c.root ?? "vault"), c.allow ?? ["."]);

describe.skipIf(!UNIX)("shared Git conformance suite (same JSON as the Rust crate)", () => {
  test("TS module: every case gives the Rust result, error kind and message; the hostile config runs nothing", async () => {
    const failures: string[] = [];
    for (const c of cases()) {
      let outcome: Outcome;
      try {
        const vault = open(c);
        const ok =
          c.op === "log"
            ? await gitLog(vault, c.skip ?? 0, c.limit ?? 0)
            : c.op === "commit"
              ? await gitCommit(vault, c.commit ?? "")
              : await gitDiff(vault, c.commit ?? "", c.path ?? "");
        outcome = { ok };
      } catch (e) {
        outcome =
          e instanceof AccessError ? { error: e.kind, message: e.message } : { error: "thrown", message: String(e) };
      }
      const failure = judge(c, outcome);
      if (failure !== null) failures.push(failure);
    }
    expect(failures).toEqual([]);
    expect(existsSync(join(built.root, "outside/ran.txt"))).toBe(false);
  }, 60_000);

  test("HTTP API: every case through lares serve gives the same answers", async () => {
    const failures: string[] = [];
    const servers = new Map<string, ReturnType<typeof startServer>>();
    try {
      for (const c of cases()) {
        const key = JSON.stringify([c.root, c.allow]);
        let server = servers.get(key);
        if (server === undefined) {
          server = startServer({
            vault: join(built.root, c.root ?? "vault"),
            allow: c.allow ?? ["."],
            assets: new Map(),
          });
          servers.set(key, server);
        }
        const query =
          c.op === "log"
            ? `skip=${c.skip ?? 0}&limit=${c.limit ?? 0}`
            : `commit=${encodeURIComponent(c.commit ?? "")}${c.op === "diff" ? `&path=${encodeURIComponent(c.path ?? "")}` : ""}`;
        const response = await fetch(`http://127.0.0.1:${server.port}/api/git/${c.op}?${query}`, {
          headers: { [TOKEN_HEADER]: server.token },
        });
        const body = (await response.json()) as { error?: string; message?: string };
        const outcome: Outcome = response.ok ? { ok: body } : { error: body.error ?? "?", message: body.message ?? "" };
        const failure = judge(c, outcome);
        if (failure !== null) failures.push(`${failure} (HTTP ${response.status})`);
      }
    } finally {
      for (const s of servers.values()) s.stop();
    }
    expect(failures).toEqual([]);
    expect(existsSync(join(built.root, "outside/ran.txt"))).toBe(false);
  }, 60_000);

  test("HTTP: skip and limit must be whole numbers", async () => {
    const server = startServer({ vault: join(built.root, "vault"), allow: ["."], assets: new Map() });
    try {
      const get = async (query: string) => {
        const r = await fetch(`http://127.0.0.1:${server.port}/api/git/log?${query}`, {
          headers: { [TOKEN_HEADER]: server.token },
        });
        return [r.status, ((await r.json()) as { message?: string }).message];
      };
      expect(await get("skip=-1&limit=5")).toEqual([400, "skip must be a whole number"]);
      expect(await get("skip=0&limit=abc")).toEqual([400, "limit must be from 1 to 200"]);
      expect(await get("limit=5")).toEqual([400, "skip must be a whole number"]);
    } finally {
      server.stop();
    }
  });
});

describe("helpers (same behaviour as the Rust unit tests)", () => {
  test("a cut patch never ends inside a character", () => {
    const b = (s: string) => Buffer.from(s, "utf8");
    expect(withoutPartialChar(b("ab"))).toEqual(b("ab"));
    expect(withoutPartialChar(b("añ"))).toEqual(b("añ"));
    expect(withoutPartialChar(b("añ").subarray(0, 2))).toEqual(b("a"));
    expect(withoutPartialChar(b("a€").subarray(0, 3))).toEqual(b("a"));
    expect(withoutPartialChar(Buffer.from([0x61, 0xff]))).toEqual(Buffer.from([0x61, 0xff]));
    // An invalid sequence at the cut is kept, as in Rust (E0 must be followed by A0..BF).
    expect(withoutPartialChar(Buffer.from([0x61, 0xe0, 0x80]))).toEqual(Buffer.from([0x61, 0xe0, 0x80]));
  });

  test("a UTC date reads the same from any Git version (newer Git prints Z)", () => {
    const date = (d: string) => commitFrom(["a", "", "n", d, "", "s"]).date;
    expect(date("2026-12-01T09:00:00Z")).toBe("2026-12-01T09:00:00+00:00");
    expect(date("2026-12-01T09:00:00+00:00")).toBe("2026-12-01T09:00:00+00:00");
    expect(date("2026-12-01T10:00:00+01:00")).toBe("2026-12-01T10:00:00+01:00");
  });

  test("records split on NUL with a trailing terminator", () => {
    expect(records(Buffer.from(""), 2, "log")).toEqual([]);
    expect(records(Buffer.from("a\0b\0c\0\0"), 2, "log")).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
    expect(() => records(Buffer.from("a\0b\0c\0"), 2, "log")).toThrow("git log: unexpected output");
  });
});
