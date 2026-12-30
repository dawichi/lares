/**
 * `lares serve` says when a listing left out entries for lack of permission, and says nothing else about them.
 * Refusals are simulated in the path resolver (every platform), then made with real permission bits on macOS, where
 * resolving an entry needs read permission. Fictional data in a temporary folder.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RunningServer, startServer } from "../src/serve/server.ts";
import { Vault } from "../src/serve/vault-access.ts";

const HEADER = "X-Lares-Listing-Incomplete";

let base = "";
let vault = "";
const servers: RunningServer[] = [];

function serve(allow: string[]): RunningServer {
  const server = startServer({ vault, allow, assets: new Map(), token: "a".repeat(64), settingsDir: null });
  servers.push(server);
  return server;
}

async function list(server: RunningServer, path: string) {
  const response = await fetch(`http://127.0.0.1:${server.port}/api/list?${new URLSearchParams({ path })}`, {
    headers: { "X-Lares-Token": server.token },
  });
  const text = await response.text();
  return { status: response.status, header: response.headers.get(HEADER), text, headers: [...response.headers] };
}

const paths = (text: string) => (JSON.parse(text) as { path: string }[]).map((entry) => entry.path);

/** Runs `body` while resolving any of `refused` (vault-relative) fails as a permission refusal would. */
async function refusing(refused: string[], body: () => Promise<void>): Promise<void> {
  const real = realpathSync.native;
  const targets = new Set(refused.map((path) => join(vault, path)));
  realpathSync.native = ((path: string) => {
    if (targets.has(path)) throw Object.assign(new Error(`EACCES: ${path}`), { code: "EACCES" });
    return real(path);
  }) as typeof real;
  try {
    await body();
  } finally {
    realpathSync.native = real;
  }
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "lares-listing-")));
  vault = join(base, "vault");
  for (const dir of [".lares", "work/deep", "private", "sources/bank", "node_modules", "other"]) {
    mkdirSync(join(vault, dir), { recursive: true });
  }
  for (const file of ["note.md", "shut.md", "work/open.md", "work/shut.md", "work/deep/plan.md", "other/a.md"]) {
    writeFileSync(join(vault, file), "Invented.\n");
  }
  writeFileSync(join(base, "outside.md"), "Invented.\n");
});
afterAll(() => {
  for (const server of servers) server.stop();
  rmSync(base, { recursive: true, force: true });
});

describe("listing with refused entries (simulated)", () => {
  test("a complete listing has no header", async () => {
    const server = serve(["."]);
    for (const path of ["", "work", "work/deep"]) expect((await list(server, path)).header).toBeNull();
  });

  test("root and nested keep their siblings and name nothing, then recover", async () => {
    const server = serve(["."]);
    const before = { root: await list(server, ""), work: await list(server, "work") };
    await refusing(["shut.md", "work/shut.md", "work/deep"], async () => {
      const root = await list(server, "");
      expect(root.header).toBe("permission");
      expect(paths(root.text)).toEqual(paths(before.root.text).filter((path) => path !== "shut.md"));
      const work = await list(server, "work");
      expect(work.header).toBe("permission");
      expect(paths(work.text)).toEqual(["work/open.md"]);
      expect(JSON.stringify(work.headers)).not.toMatch(/shut|deep|work|\.md/);
      expect(JSON.stringify(work.headers)).not.toContain(base);
    });
    expect((await list(server, "")).header).toBeNull();
    const after = await list(server, "work");
    expect({ header: after.header, text: after.text }).toEqual({ header: null, text: before.work.text });
  });

  test("an entry the rules refuse is never signalled", async () => {
    const server = serve(["."]);
    await refusing(["private", "sources", "node_modules"], async () => {
      expect((await list(server, "")).header).toBeNull();
    });
    const narrow = serve(["work/deep"]);
    await refusing(["work/open.md", "work/shut.md"], async () => {
      expect((await list(narrow, "work")).header).toBeNull();
    });
    // A folder on the way to an allowed one is eligible.
    await refusing(["work/deep"], async () => {
      expect((await list(narrow, "work")).header).toBe("permission");
    });
  });

  test.skipIf(process.platform === "win32")("a link that can't be resolved is never signalled", async () => {
    const links = ["to-outside", "to-private", "to-note"];
    symlinkSync(join(base, "outside.md"), join(vault, "other/to-outside"));
    symlinkSync(join(vault, "private"), join(vault, "other/to-private"));
    symlinkSync(join(vault, "note.md"), join(vault, "other/to-note"));
    try {
      const server = serve(["."]);
      await refusing(
        links.map((name) => `other/${name}`),
        async () => {
          const other = await list(server, "other");
          expect(other.header).toBeNull();
          expect(paths(other.text)).toEqual(["other/a.md"]);
        },
      );
    } finally {
      for (const name of links) rmSync(join(vault, "other", name));
    }
  });

  test("`list` returns the same entries as before", () => {
    const access = Vault.open(vault, ["."]);
    expect(access.list("work")).toEqual(access.listing("work").entries);
  });
});

describe.skipIf(process.platform !== "darwin" || process.getuid?.() === 0)("real permission bits (macOS)", () => {
  test("a denied file and a fully denied folder are signalled; a folder that can't be entered fails", async () => {
    const server = serve(["."]);
    const file = join(vault, "work/shut.md");
    const folder = join(vault, "work/deep");
    try {
      chmodSync(file, 0o000);
      chmodSync(folder, 0o000);
      const work = await list(server, "work");
      expect(work.header).toBe("permission");
      expect(paths(work.text)).toEqual(["work/open.md"]);
      // Readable but not enterable: listed in its parent, and its own listing fails as before.
      chmodSync(file, 0o644);
      chmodSync(folder, 0o400);
      expect((await list(server, "work")).header).toBeNull();
      const deep = await list(server, "work/deep");
      expect({ status: deep.status, header: deep.header }).toEqual({ status: 500, header: null });
      expect(deep.text).not.toContain(base);
    } finally {
      chmodSync(file, 0o644);
      chmodSync(folder, 0o755);
    }
    expect((await list(server, "work")).header).toBeNull();
  });
});
