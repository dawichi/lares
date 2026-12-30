/** A folder that can't be listed, and a view that can't be drawn, never take the rest down. Fictional data only. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { VaultState } from "../src/vault.tsx";

// ipc.ts decides desktop or web from the page's origin when it loads: stand in for the desktop app's origin.
const stub = globalThis as { window?: unknown };
const before = stub.window;
let broken: readonly string[] = [];
const listing: Record<string, readonly (readonly [string, "file" | "directory"])[]> = {
  "": [
    [".lares", "directory"],
    ["loops.md", "file"],
    ["home", "directory"],
    ["work", "directory"],
  ],
  ".lares": [[".lares/manifest.yaml", "file"]],
  home: [["home/note.md", "file"]],
  work: [["work/note.md", "file"]],
};
const texts = new Map<string, string>();
beforeAll(() => {
  stub.window = {
    location: { protocol: "tauri:", host: "localhost", hash: "" },
    __TAURI__: {
      core: {
        invoke: (command: string, args: { path: string }) => {
          if (broken.includes(args.path)) return Promise.reject(`${args.path}: permission denied`);
          if (command === "vault_read_text") return Promise.resolve(texts.get(args.path) ?? "Invented note.\n");
          const entries = listing[args.path] ?? [];
          return Promise.resolve(entries.map(([path, kind]) => ({ path, kind, size: 0 })));
        },
      },
    },
  };
});
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});
beforeEach(() => {
  broken = [];
  texts.set(".lares/manifest.yaml", "vault:\n  timezone: UTC\n");
  texts.delete("home/note.md");
  setSystemTime(new Date("2026-12-08T12:00:00Z"));
});
afterEach(() => {
  setSystemTime();
});

async function load(previous?: VaultState) {
  const { loadVault } = await import("../src/vault.tsx");
  return loadVault(previous);
}

async function ready(previous?: VaultState) {
  const state = await load(previous);
  if (state.kind !== "ready") throw new Error(`expected a ready state, got ${JSON.stringify(state)}`);
  return state;
}

const paths = (state: { readonly files: ReadonlyMap<unknown, string> }) => [...state.files.keys()].map(String).sort();
const ALL = [".lares/manifest.yaml", "home/note.md", "loops.md", "work/note.md"];
const WITHOUT_WORK = [".lares/manifest.yaml", "home/note.md", "loops.md"];

describe("unreadable folders", () => {
  test("a first load leaves the folder out and says so", async () => {
    broken = ["work"];
    const state = await ready();
    expect(paths(state)).toEqual(WITHOUT_WORK);
    expect(state.missing).toEqual(["work"]);
  });

  test("access lost after a load drops that data, while the rest and the date keep refreshing", async () => {
    const first = await ready();
    expect(paths(first)).toEqual(ALL);
    expect(first.today).toBe("2026-12-08");

    broken = ["work"];
    texts.set("home/note.md", "Changed invented note.\n");
    const second = await ready(first);
    expect(paths(second)).toEqual(WITHOUT_WORK);
    expect([...second.files.values()]).toContain("Changed invented note.\n");
    expect(second.snapshot.notes.map((note) => String(note.path))).not.toContain("work/note.md");
    expect(second.missing).toEqual(["work"]);

    // The failure persists over midnight with no file changes: the snapshot is reused, the date is not.
    setSystemTime(new Date("2026-12-09T12:00:00Z"));
    const third = await ready(second);
    expect(third.snapshot).toBe(second.snapshot);
    expect(third.today).toBe("2026-12-09");
    expect(third.missing).toEqual(["work"]);

    broken = [];
    const recovered = await ready(third);
    expect(paths(recovered)).toEqual(ALL);
    expect(recovered.missing).toEqual([]);
  });

  test("an unreadable root fails the load, keeps none of the old data, and recovers", async () => {
    const first = await ready();
    broken = [""];
    const failed = await load(first);
    expect(failed).toEqual({ kind: "failed", message: ": permission denied" });
    broken = [];
    expect(paths(await ready(failed))).toEqual(ALL);
  });

  test("the warning names the folders and is absent when there are none", async () => {
    const { IncompleteData } = await import("../src/components/IncompleteData.tsx");
    const html = renderToStaticMarkup(<IncompleteData folders={["work"]} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("work");
    expect(renderToStaticMarkup(<IncompleteData folders={[]} />)).toBe("");
  });
});

describe("render failures", () => {
  test("the boundary shows its fallback and tries again when its key changes", async () => {
    const { ErrorBoundary } = await import("../src/components/ErrorBoundary.tsx");
    const failed = { message: "Error: broken", key: 1 };
    const boundary = new ErrorBoundary({ children: "view", resetKey: 1, fallback: (m) => m });
    boundary.state = { ...failed, ...ErrorBoundary.getDerivedStateFromError(new Error("broken")) };
    expect(boundary.render()).toBe("Error: broken");
    expect(ErrorBoundary.getDerivedStateFromProps({ resetKey: 1 }, failed)).toBeNull();
    expect(ErrorBoundary.getDerivedStateFromProps({ resetKey: 2 }, failed)).toEqual({ message: null, key: 2 });
  });

  test("the root fallback is an alert with a way out", async () => {
    const { RootFailure } = await import("../src/components/RootBoundary.tsx");
    const html = renderToStaticMarkup(<RootFailure message="Error: broken" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Reload");
  });
});
