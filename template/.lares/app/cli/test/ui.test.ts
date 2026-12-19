import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { textImage } from "../src/release.ts";
import { resetChanges } from "../src/reset-app.ts";
import { uiCommand } from "../src/ui.ts";
import { tempVault, write } from "./git-vault.ts";

const base = ".lares/app/desktop/ui/src/personal/";
const theme = "custom/ui/surface.css";
test("owner draft needs approval for the exact source and current destination; leaves core alone", () => {
  const { dir, cleanup } = tempVault({ git: false });
  try {
    const dest = `${base}surface.css`;
    const read = (file: string) => readFileSync(join(dir, file), "utf8");
    write(dir, dest, "stock");
    write(dir, theme, "main { color: red }");
    write(dir, "custom/ui/index.ts", "ignored");
    write(dir, ".lares/app/core/src/index.ts", "original");
    write(dir, ".lares/app/CUSTOM.md", "# Other\n");
    const apply = () => [
      "apply",
      "--approve",
      `ordinary:${/Plan digest: (\w+)/.exec(uiCommand(["plan"], dir).out)?.[1]}`,
    ];
    const first = apply();
    expect(read(dest)).toBe("stock");
    write(dir, theme, "body {}");
    expect(uiCommand(first, dir).code).toBe(2);
    const second = apply();
    write(dir, dest, "new base");
    expect(uiCommand(second, dir).code).toBe(2);
    expect(uiCommand(apply(), dir).code).toBe(0);
    expect(read(dest)).toBe("body {}");
    expect(read(".lares/app/core/src/index.ts")).toBe("original");
    expect(read(".lares/app/CUSTOM.md")).toContain("# Other");
    expect(read(".lares/app/CUSTOM.md")).toContain(dest);
    expect(uiCommand(["plan"], dir).out).toContain("No file changes");
  } finally {
    cleanup();
  }
});
test("refuse binary, oversized, secret-bearing or linked drafts", () => {
  const { dir, cleanup } = tempVault({ git: false });
  try {
    write(dir, `${base}surface.css`, "stock");
    for (const data of ["\0", "a".repeat(524289), `ghp_${"x".repeat(38)}`]) {
      write(dir, theme, data);
      expect(uiCommand(["plan"], dir).code).toBe(2);
    }
    if (process.platform !== "win32") {
      symlinkSync(join(dir, theme), join(dir, "custom/ui/Surface.tsx"));
      expect(uiCommand(["plan"], dir).out).toContain("regular file");
    }
  } finally {
    cleanup();
  }
});

const src = ".lares/app/desktop/ui/src/";
const areas = 'import { href } from "../router.ts";\nexport const Areas = () => href;\n';
const stock: Record<string, string> = {
  "views/Areas.tsx": areas,
  "views/Daily.tsx": "export const Daily = 1;\n",
  "components/ui/badge.tsx": "export const Badge = 1;\n",
  "styles.css": '@import "tailwindcss";\nbody { color: black }\n',
  "lib/status.ts": "export const status = 1;\n",
  "chart.tsx": "export default 1;\n",
  "ipc.ts": "export const invoke = 1;\n",
  "vault.tsx": "export const useVault = 1;\n",
  "lib/vault-model.ts": "export const model = 1;\n",
  "App.tsx": "export const App = 1;\n",
};
const sourceVault = () => {
  const vault = tempVault({ git: false });
  for (const [file, text] of Object.entries(stock)) write(vault.dir, src + file, text);
  return vault;
};
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const draftOf = (out: string, rel: string) =>
  out.split("\n").flatMap((l) => (l.endsWith(`/${rel}`) ? [l.split(": ")[1] as string] : []))[0] as string;
const digestOf = (dir: string, paths: string[]) => {
  const plan = uiCommand(["plan", ...paths], dir);
  expect(plan.code).toBe(0);
  return /Plan digest: (\w+)/.exec(plan.out)?.[1] as string;
};

test("source drafts: several files are copied, planned, approved and recorded; unrelated drafts stay out", () => {
  const { dir, cleanup } = sourceVault();
  try {
    const paths = ["views/Areas.tsx", "components/ui/badge.tsx", "styles.css"];
    write(dir, ".lares/app/CUSTOM.md", "## Dashboard source edits\n\n## Other\n");
    const made = uiCommand(["draft", ...paths], dir);
    expect(made.code).toBe(0);
    const drafts = Object.fromEntries(paths.map((p) => [p, draftOf(made.out, p)]));
    for (const [p, d] of Object.entries(drafts)) {
      expect(d).toMatch(new RegExp(`^custom/ui/edits/[0-9a-f]{64}/${p}$`));
      expect(read(dir, d)).toBe(stock[p] as string);
    }
    write(dir, drafts["views/Areas.tsx"] as string, `${areas}// mine\n`);
    write(dir, drafts["components/ui/badge.tsx"] as string, "export const Badge = 2;\n");
    // An existing draft is never overwritten, and a draft for an unnamed path is never used.
    expect(uiCommand(["draft", "views/Areas.tsx"], dir).out).toContain("Kept existing draft");
    expect(uiCommand(["draft", "views/Areas.tsx"], dir).out).toContain("already contains edits");
    expect(read(dir, drafts["views/Areas.tsx"] as string)).toContain("// mine");
    const other = draftOf(uiCommand(["draft", "views/Daily.tsx"], dir).out, "views/Daily.tsx");
    write(dir, other, "export const Daily = 2;\n");
    write(dir, ".lares/app/core/src/index.ts", "original");

    const plan = uiCommand(["plan", ...paths], dir);
    expect(plan.out).toContain(`${src}views/Areas.tsx`);
    expect(plan.out).toContain(`${src}components/ui/badge.tsx`);
    expect(plan.out).not.toContain(`${src}styles.css`);
    expect(plan.out).not.toContain("Daily");
    expect(plan.out).toContain(
      `git diff --no-index --no-ext-diff --no-textconv -- ${src}views/Areas.tsx ${drafts["views/Areas.tsx"]}`,
    );
    expect(plan.out).toContain("Ordinary changes");
    const digest = digestOf(dir, paths);
    expect(uiCommand(["apply", ...paths, "--approve", "ordinary:0000"], dir).code).toBe(2);
    expect(read(dir, `${src}views/Areas.tsx`)).toBe(areas);
    expect(uiCommand(["apply", ...paths, "--approve", `ordinary:${digest}`], dir).code).toBe(0);
    expect(read(dir, `${src}views/Areas.tsx`)).toContain("// mine");
    expect(read(dir, `${src}components/ui/badge.tsx`)).toBe("export const Badge = 2;\n");
    expect(read(dir, `${src}styles.css`)).toBe(stock["styles.css"] as string);
    expect(read(dir, `${src}views/Daily.tsx`)).toBe(stock["views/Daily.tsx"] as string);
    expect(read(dir, ".lares/app/core/src/index.ts")).toBe("original");
    const notes = read(dir, ".lares/app/CUSTOM.md");
    expect(notes).toContain(`\`${src}views/Areas.tsx\``);
    expect(notes).toContain(`\`${src}components/ui/badge.tsx\``);
    expect(notes).not.toContain("styles.css");
    expect(uiCommand(["plan", ...paths], dir).out).toContain("No file changes");

    // A later round extends the same CUSTOM.md section, so a feature reset keeps working.
    const later = draftOf(uiCommand(["draft", "lib/status.ts"], dir).out, "lib/status.ts");
    write(dir, later, "export const status = 2;\n");
    const next = digestOf(dir, ["lib/status.ts"]);
    expect(uiCommand(["apply", "lib/status.ts", "--approve", `ordinary:${next}`], dir).code).toBe(0);
    const merged = read(dir, ".lares/app/CUSTOM.md");
    expect(merged.match(/## Dashboard source edits/g)).toHaveLength(1);
    expect(merged).toContain(`${src}lib/status.ts`);
  } finally {
    cleanup();
  }
});

test("a stale base or a changed draft cannot be applied", () => {
  const { dir, cleanup } = sourceVault();
  try {
    const file = `${src}views/Areas.tsx`;
    const draft = draftOf(uiCommand(["draft", "views/Areas.tsx"], dir).out, "views/Areas.tsx");
    write(dir, draft, `${areas}// one\n`);
    const digest = digestOf(dir, ["views/Areas.tsx"]);
    write(dir, draft, `${areas}// two\n`);
    expect(uiCommand(["apply", "views/Areas.tsx", "--approve", `ordinary:${digest}`], dir).out).toContain("changed");
    const second = digestOf(dir, ["views/Areas.tsx"]);
    write(dir, file, `${areas}// new release\n`);
    const stale = uiCommand(["plan", "views/Areas.tsx"], dir);
    expect(stale.code).toBe(2);
    expect(stale.out).toContain("different base");
    expect(uiCommand(["apply", "views/Areas.tsx", "--approve", `ordinary:${second}`], dir).code).toBe(2);
    expect(read(dir, file)).toBe(`${areas}// new release\n`);
    // A new draft starts from the new base, next to the old one.
    const fresh = draftOf(uiCommand(["draft", "views/Areas.tsx"], dir).out, "views/Areas.tsx");
    expect(fresh).not.toBe(draft);
    expect(uiCommand(["draft", "views/Areas.tsx"], dir).out).toContain("older bases");
    expect(read(dir, fresh)).toContain("new release");
    expect(readdirSync(join(dir, "custom/ui/edits"))).toHaveLength(2);
    expect(uiCommand(["plan", "views/Areas.tsx"], dir).out).toContain("No file changes");
    // No draft at all is its own error.
    expect(uiCommand(["plan", "views/Daily.tsx"], dir).out).toContain("No draft");
  } finally {
    cleanup();
  }
});

test("only existing presentation sources can be drafted", () => {
  const { dir, cleanup } = sourceVault();
  try {
    const refused = [
      "chart.tsx",
      "ipc.ts",
      "vault.tsx",
      "App.tsx",
      "lib/vault-model.ts",
      "personal/Surface.tsx",
      "views/Missing.tsx",
      "views/nested/Deep.tsx",
      "views/Areas.ts",
      "../ipc.ts",
      "views/../ipc.ts",
      "views/./Areas.tsx",
      "/etc/passwd",
      "views\\Areas.tsx",
      ".lares/app/desktop/ui/src/views/Areas.tsx",
      "--approve",
    ];
    expect(uiCommand(["draft", "views/areas.tsx"], dir).code).toBe(2);
    for (const path of refused) expect(uiCommand(["draft", path], dir).code).toBe(2);
    expect(uiCommand(["draft", "views/Areas.tsx", "views/Areas.tsx"], dir).code).toBe(2);
    // One bad path creates nothing, even beside good ones.
    expect(uiCommand(["draft", "views/Areas.tsx", "chart.tsx"], dir).code).toBe(2);
    expect(uiCommand(["draft", "views/Areas.tsx", "views/Missing.tsx"], dir).code).toBe(2);
    expect(existsSync(join(dir, "custom"))).toBe(false);
    if (process.platform !== "win32") {
      symlinkSync(join(dir, `${src}views/Daily.tsx`), join(dir, `${src}views/Linked.tsx`));
      expect(uiCommand(["draft", "views/Linked.tsx"], dir).out).toContain("regular file");
      write(dir, "elsewhere/Areas.tsx", "x");
      symlinkSync(join(dir, "elsewhere"), join(dir, `${src}components/Evil`));
      expect(uiCommand(["draft", "components/Evil/Areas.tsx"], dir).code).toBe(2);
    }
  } finally {
    cleanup();
  }
});

test("drafts that add network, dynamic code, new imports, secrets or resource references are refused", () => {
  const { dir, cleanup } = sourceVault();
  try {
    const attempt = (rel: string, text: string) => {
      const draft = draftOf(uiCommand(["draft", rel], dir).out, rel);
      write(dir, draft, text);
      return uiCommand(["plan", rel], dir);
    };
    for (const added of [
      'fetch("x");',
      "new WebSocket(u);",
      "eval(c);",
      'const m = () => import("../chart.tsx");',
      "const m = (n: string) => import(n);",
      'const u = "https://example.invalid/a";',
      "document.write(x);",
      `const t = "ghp_${"x".repeat(38)}";`,
    ])
      expect(attempt("views/Areas.tsx", `${areas}${added}\n`).code).toBe(2);
    expect(attempt("views/Areas.tsx", `import { invoke } from "../ipc.ts";\n${areas}`).out).toContain(
      "adds the import",
    );
    expect(attempt("views/Areas.tsx", `import x from "left-pad";\n${areas}`).out).toContain("adds the import");
    expect(
      attempt("styles.css", `${stock["styles.css"]}@import url("https://example.invalid/a.css");\n`).out,
    ).toContain("resource reference");
    // Local presentation imports and plain edits are fine.
    expect(attempt("views/Areas.tsx", `import { Badge } from "../components/ui/badge.tsx";\n${areas}`).code).toBe(0);
  } finally {
    cleanup();
  }
});

test("a reset of the recorded feature restores the stock source and the notes", () => {
  const { dir, cleanup } = sourceVault();
  try {
    const draft = draftOf(uiCommand(["draft", "views/Areas.tsx"], dir).out, "views/Areas.tsx");
    write(dir, draft, `${areas}// mine\n`);
    const digest = digestOf(dir, ["views/Areas.tsx"]);
    expect(uiCommand(["apply", "views/Areas.tsx", "--approve", `ordinary:${digest}`], dir).code).toBe(0);
    const dest = `${src}views/Areas.tsx`;
    const base = new Map([
      [dest, textImage(areas)],
      [".lares/app/LICENSE", textImage("license")],
    ]);
    const reset = resetChanges(dir, base, { full: false, paths: [], features: ["Dashboard source edits"] });
    expect(reset.changes.find((c) => c.path === dest)?.after?.bytes.toString()).toBe(areas);
    expect(reset.changes.find((c) => c.path === ".lares/app/CUSTOM.md")?.after?.bytes.toString()).not.toContain(
      "Areas",
    );
  } finally {
    cleanup();
  }
});
