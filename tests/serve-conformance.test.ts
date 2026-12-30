import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type RunningServer, startServer, TOKEN_HEADER } from "../template/.lares/app/cli/src/serve/server.ts";
import { AccessError, Vault } from "../template/.lares/app/cli/src/serve/vault-access.ts";
import { applies, buildTree, judge, loadSuite, type Outcome, type Suite } from "./conformance.ts";

let suite: Suite;
let tree: { root: string; cleanup: () => void };
beforeAll(async () => {
  suite = await loadSuite();
  tree = buildTree(suite);
});
afterAll(() => tree.cleanup());

const outcome = (run: () => unknown): Outcome => {
  try {
    return { ok: run() };
  } catch (e) {
    return e instanceof AccessError ? { error: e.kind, message: e.message } : { error: "thrown", message: String(e) };
  }
};

describe("shared conformance suite (same JSON as the Rust crate)", () => {
  test("TS module: every case gives the Rust result, error kind and message", () => {
    const failures: string[] = [];
    for (const o of suite.opens) {
      const r = outcome(() => Vault.open(join(tree.root, o.root), o.allow, suite.limit));
      if (!("error" in r) || r.error !== o.error || (o.message !== undefined && r.message !== o.message)) {
        failures.push(`open ${o.name}: got ${JSON.stringify(r)}`);
      }
    }
    for (const c of suite.cases.filter(applies)) {
      const vault = Vault.open(join(tree.root, "vault"), c.allow, suite.limit);
      const failure = judge(
        c,
        outcome(() => (c.op === "list" ? vault.list(c.path) : vault.readText(c.path))),
      );
      if (failure !== null) failures.push(failure);
    }
    expect(failures).toEqual([]);
  });

  test("HTTP API: every case through lares serve gives the same answers", async () => {
    const failures: string[] = [];
    const servers = new Map<string, RunningServer>();
    try {
      for (const c of suite.cases.filter(applies)) {
        const key = JSON.stringify(c.allow);
        let server = servers.get(key);
        if (server === undefined) {
          server = startServer({
            vault: join(tree.root, "vault"),
            allow: c.allow,
            assets: new Map(),
            maxBytes: suite.limit,
          });
          servers.set(key, server);
        }
        const url = `http://127.0.0.1:${server.port}/api/${c.op}?path=${encodeURIComponent(c.path)}`;
        const response = await fetch(url, { headers: { [TOKEN_HEADER]: server.token } });
        const body = (await response.json()) as { text?: string; error?: string; message?: string };
        const result: Outcome = response.ok
          ? { ok: c.op === "list" ? body : body.text }
          : { error: body.error ?? "?", message: body.message ?? "" };
        const failure = judge(c, result);
        if (failure !== null) failures.push(`${failure} (HTTP ${response.status})`);
      }
    } finally {
      for (const s of servers.values()) s.stop();
    }
    expect(failures).toEqual([]);
  });

  test("an invalid allow-list stops the server before it listens", () => {
    for (const o of suite.opens) {
      expect(() => startServer({ vault: join(tree.root, o.root), allow: o.allow, assets: new Map() }), o.name).toThrow(
        AccessError,
      );
    }
  });
});
