/**
 * One bad file never makes the whole vault unreadable (0.6.0 #5, #6, #14, #15). Fictional data only.
 */
import { describe, expect, test } from "bun:test";
import {
  agenda,
  buildSnapshot,
  contextEntries,
  findContext,
  parseYamlMapping,
  readVaultFiles,
  unreadableFiles,
  VaultFiles,
  type VaultPath,
  type VaultReader,
} from "../src/index.ts";

const schema = (name: string) => Bun.file(new URL(`../../../schemas/${name}`, import.meta.url)).text();
const STATUS_SCHEMA = await schema("types/status.schema.json");
const MANIFEST_SCHEMA = await schema("framework/manifest.schema.json");
const STATUS_SCHEMA_PATH = ".lares/schemas/types/status.schema.json" as VaultPath;
const MANIFEST_SCHEMA_PATH = ".lares/schemas/framework/manifest.schema.json" as VaultPath;
const MANIFEST = "lares: 0.6.0\nbun: 1.3.0\nvault:\n  name: Demo\n  timezone: Europe/Madrid\nmodules: []\n";

const status = (fields: string, body = "# Area\n") => `---\ntype: status\n${fields}---\n${body}`;

function vault(extra: Record<string, string>): Map<VaultPath, string> {
  return new Map<VaultPath, string>([
    [STATUS_SCHEMA_PATH, STATUS_SCHEMA],
    [MANIFEST_SCHEMA_PATH, MANIFEST_SCHEMA],
    [".lares/manifest.yaml" as VaultPath, MANIFEST],
    ...Object.entries(extra).map(([path, text]) => [path as VaultPath, text] as const),
  ]);
}

/** A reader over an in-memory vault whose `fail` paths reject like the Rust and Bun readers do. */
function reader(files: Record<string, string>, fail: Record<string, unknown> = {}): VaultReader {
  return {
    listFiles: async () => [...Object.keys(files), ...Object.keys(fail)] as VaultPath[],
    readText: async (path) => {
      if (path in fail) throw fail[path];
      return files[path] ?? "";
    },
  };
}

describe("#5: an unresolved YAML alias is an issue on that file, never a crash", () => {
  test("doctor's snapshot names the file, and the other notes are still read", () => {
    const snapshot = buildSnapshot(
      vault({
        "areas/home/status.md": status("summary: Calm\n"),
        "notes/tagged.md": "---\ntags: *important*\n---\nBody\n",
        "notes/titled.md": "---\ntitle: *foo\n---\nBody\n",
      }),
    );
    const bad = snapshot.issues.filter((i) => i.code === "frontmatter.invalid-yaml").map((i) => i.path);
    expect(bad).toEqual(["notes/tagged.md", "notes/titled.md"] as VaultPath[]);
    expect(snapshot.issues.find((i) => i.path === "notes/tagged.md")?.message).toContain("quote a value");
    expect(snapshot.notes.map((n) => n.path)).toEqual(["areas/home/status.md"] as VaultPath[]);
  });

  test("context search still answers, and leaves the unreadable note out", () => {
    const files = vault({
      "notes/garden.md": "# Garden\nTomatoes in the greenhouse.\n",
      "notes/tagged.md": "---\ntags: *important*\n---\nTomatoes kept private.\n",
    });
    const hits = findContext(contextEntries(buildSnapshot(files), files), "tomatoes");
    expect(hits.map((h) => h.path)).toEqual(["notes/garden.md"] as VaultPath[]);
  });

  test("a framework YAML file with an unresolved alias is invalid, not a crash", () => {
    const result = parseYamlMapping("lares: *version\n");
    expect(result.ok).toBe(false);
    const snapshot = buildSnapshot(new Map([...vault({}), [".lares/manifest.yaml" as VaultPath, "lares: *v\n"]]));
    expect(snapshot.issues.map((i) => i.code)).toContain("framework.manifest-invalid");
  });
});

describe("#6: one unreadable file is reported, the rest of the vault loads", () => {
  test("a Latin-1, oversize or vanished file is skipped with a reason, without its content or path prefix", async () => {
    const files = await readVaultFiles(
      reader(
        { "areas/home/status.md": status("summary: Calm\n"), "notes/a.md": "# A\n" },
        {
          "notes/latin1.md": new Error("notes/latin1.md: not UTF-8 text"),
          "data/big.csv": "data/big.csv: 25000000 bytes, over the 20971520-byte limit",
          "notes/gone.md": new Error("ENOENT: no such file or directory, open '/somewhere/notes/gone.md'"),
          "notes/odd.md": new Error("something unexpected: Robin's diary line"),
        },
      ),
    );
    expect(Array.from(files.keys(), String).sort()).toEqual(["areas/home/status.md", "notes/a.md"]);
    expect(unreadableFiles(files)).toEqual([
      { path: "notes/latin1.md", reason: "not UTF-8 text" },
      { path: "data/big.csv", reason: "25000000 bytes, over the 20971520-byte limit" },
      { path: "notes/gone.md", reason: "no longer there (moved or deleted while it was read)" },
      { path: "notes/odd.md", reason: "read failed" },
    ] as never);
  });

  test("text with a NUL character (UTF-16 without a byte-order mark) is not UTF-8 text", async () => {
    const files = await readVaultFiles(reader({ "notes/utf16.md": "#\0 \0N\0o\0t\0e\0", "notes/a.md": "# A\n" }));
    expect(unreadableFiles(files)).toEqual([{ path: "notes/utf16.md", reason: "not UTF-8 text" }] as never);
  });

  test("the snapshot reports each unreadable file as an error and does not call it missing", () => {
    const declared = JSON.stringify({
      name: "demo.visits",
      path: "data/visits.csv",
      schema: { fields: [{ name: "day", type: "date" }] },
    });
    const files = new VaultFiles(
      [...vault({ ".lares/schemas/datasets/demo.visits.json": declared })],
      [
        { path: "data/visits.csv" as VaultPath, reason: "not UTF-8 text" },
        { path: ".lares/manifest.yaml" as VaultPath, reason: "read failed" },
      ],
    );
    files.delete(".lares/manifest.yaml" as VaultPath);
    const snapshot = buildSnapshot(files);
    const codes = snapshot.issues.map((i) => [i.code, String(i.path), i.severity]);
    expect(codes).toContainEqual(["file.unreadable", "data/visits.csv", "error"]);
    expect(codes).toContainEqual(["file.unreadable", ".lares/manifest.yaml", "error"]);
    expect(codes.map(([code]) => code)).not.toContain("dataset.missing-file");
    expect(codes.map(([code]) => code)).not.toContain("framework.manifest-missing");
  });

  test("only a failure to list the vault rejects", async () => {
    const broken: VaultReader = {
      listFiles: () => Promise.reject(new Error("cannot list")),
      readText: async () => "",
    };
    await expect(readVaultFiles(broken)).rejects.toThrow("cannot list");
  });
});

describe("#14: doctor warns when an area's status.md has no type", () => {
  test("no frontmatter, or frontmatter without type, is a status.untyped warning", () => {
    const snapshot = buildSnapshot(
      vault({
        "areas/car/status.md": "# Car\nNo header at all.\n",
        "areas/fun/status.md": "---\nsummary: Weekend plans\n---\n# Fun\n",
        "areas/home/status.md": status("summary: Calm\n"),
        "notes/plain.md": "# Not an area\n",
      }),
    );
    const untyped = snapshot.issues.filter((i) => i.code === "status.untyped");
    expect(untyped.map((i) => [String(i.path), i.severity])).toEqual([
      ["areas/car/status.md", "warning"],
      ["areas/fun/status.md", "warning"],
    ]);
  });
});

describe("#15: a cosmetic warning keeps the area's milestone in the agenda", () => {
  const range = { today: "2026-05-01", from: "2026-05-01", to: "2026-05-31" };
  const milestone = (identity: string) =>
    status(
      `area: car\nupdated: 2026-04-01\nsummary: Fine\nmilestone_date: 2026-05-20\nmilestone_title: Inspection\n${identity}`,
    );

  test("an unknown icon or color is a warning, and the milestone stays", () => {
    for (const identity of ["icon: car\n", "icon: spaceship\n", "color: plaid\n"]) {
      const snapshot = buildSnapshot(vault({ "areas/car/status.md": milestone(identity) }));
      expect(snapshot.issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(agenda(snapshot, range).items.map((i) => i.title)).toEqual(["Inspection"]);
    }
  });

  test("an error still removes the record", () => {
    const snapshot = buildSnapshot(
      vault({
        "areas/car/status.md": milestone("milestone_extra: [1]\n").replace("updated: 2026-04-01", "updated: someday"),
      }),
    );
    expect(snapshot.issues.some((i) => i.severity === "error" && i.code === "note.schema-violation")).toBe(true);
    expect(agenda(snapshot, range).items).toEqual([]);
  });
});
