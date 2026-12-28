/**
 * Refresh reads the Git history again (issue 22): a record's recent changes are cached for the session, and
 * Changes read their first page once. Both start over after `refreshHistory`. Fictional commits only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

interface Stub {
  window?: unknown;
}
const stub = globalThis as Stub;
const before = stub.window;

/** The commands the page sent, and what the next `vault_git_log` says is the newest commit. */
const calls: string[] = [];
let newest = "first";
let failLog = false;

const commit = (subject: string, oid: string) => ({
  oid,
  parents: [],
  author: "Robin Vale",
  date: "2026-12-08T09:00:00+00:00",
  subject,
  agent: null,
});

function invoke(command: string, args?: Record<string, unknown>): Promise<unknown> {
  calls.push(command);
  if (command === "vault_git_log") {
    if (failLog) return Promise.reject(new Error("the log is not readable"));
    return Promise.resolve({ repository: true, commits: [commit(newest, `oid-${newest}`)], more: false });
  }
  const oid = String(args?.["commit"]);
  return Promise.resolve({
    commit: commit(oid.replace("oid-", ""), oid),
    message: oid,
    files: [{ path: "notes/idea.md", status: "modified", added: 1, deleted: 0 }],
    hidden: 0,
    omitted: 0,
  });
}

beforeAll(() => {
  stub.window = {
    location: { protocol: "tauri:", host: "localhost", hash: "" },
    __TAURI__: { core: { invoke } },
  };
});
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});
beforeEach(() => {
  calls.length = 0;
  newest = "first";
  failLog = false;
});

const subjects = (history: { commits: readonly { subject: string }[] }) => history.commits.map((c) => c.subject);

describe("a file's history", () => {
  test("is read once and kept until Refresh, then read again", async () => {
    const { fileHistory, refreshHistory } = await import("../src/lib/history.ts");
    refreshHistory();
    const first = await fileHistory("notes/idea.md");
    expect(subjects(first)).toEqual(["first"]);
    newest = "second";
    expect(subjects(await fileHistory("notes/idea.md"))).toEqual(["first"]);
    expect(calls.filter((c) => c === "vault_git_log")).toHaveLength(1);
    refreshHistory();
    expect(subjects(await fileHistory("notes/idea.md"))).toEqual(["second"]);
    expect(calls.filter((c) => c === "vault_git_log")).toHaveLength(2);
  });

  test("a read that fails is not kept, and a late failure never drops the read that replaced it", async () => {
    const { fileHistory, refreshHistory } = await import("../src/lib/history.ts");
    refreshHistory();
    failLog = true;
    const failed = fileHistory("notes/other.md");
    refreshHistory();
    failLog = false;
    const good = fileHistory("notes/other.md");
    await expect(failed).rejects.toThrow("not readable");
    await good;
    const logs = () => calls.filter((c) => c === "vault_git_log").length;
    const reads = logs();
    await fileHistory("notes/other.md");
    expect(logs()).toBe(reads);
  });
});

function Generation(props: { readonly use: () => number }) {
  return <b>{props.use()}</b>;
}

describe("the Refresh signal", () => {
  test("tells every listener once per Refresh, until it is removed", async () => {
    const { refreshHistory, subscribeHistory } = await import("../src/lib/history.ts");
    let told = 0;
    const stop = subscribeHistory(() => {
      told += 1;
    });
    refreshHistory();
    refreshHistory();
    stop();
    refreshHistory();
    expect(told).toBe(2);
  });

  test("its generation changes at every Refresh, so a history that lists it starts again", async () => {
    const { refreshHistory, useHistoryGeneration } = await import("../src/lib/history.ts");
    const read = () =>
      Number(/<b>(\d+)<\/b>/.exec(renderToStaticMarkup(<Generation use={useHistoryGeneration} />))?.[1]);
    const start = read();
    refreshHistory();
    expect(read()).toBe(start + 1);
  });
});
